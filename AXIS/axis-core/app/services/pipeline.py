"""evidence / chunks -> rules (create, de-duplicate, supersede) + drift alerts."""
from typing import Literal

from psycopg import Connection
from pydantic import BaseModel

from ..config import get_settings
from ..db import vec
from ..embeddings import embed_one
from ..llm import LLMError, generate_json
from . import knowledge as K
from .extraction import Candidate
from .linter import deterministic_hits


class Relation(BaseModel):
    relation: Literal["same", "replaces", "unrelated"]


def judge(old: dict, new: Candidate) -> str:
    prompt = (
        f"EXISTING RULE: {old['title']} - {old['body']}\nNEW STATEMENT: {new.title} - {new.body}\n\n"
        'Is the new statement the "same" rule, does it "replace" (change/contradict/update) the existing rule, or is it "unrelated"?\n'
        'Return JSON {"relation": "same" | "replaces" | "unrelated"}'
    )
    try:
        return generate_json(prompt, Relation, timeout=20).relation
    except LLMError:
        return "unrelated"  # when unsure keep both: losing a rule is worse than having two


def consolidate(c: Connection, project_id, cand: Candidate, *, source: dict, evidence_id=None) -> tuple[str, dict | None]:
    """-> (outcome, node)  outcome: created | duplicate | superseded"""
    s = get_settings()
    emb = embed_one(f"{cand.title}. {cand.body}")
    near = c.execute(
        """select id, ref, title, body, 1 - (embedding <=> %s::vector) as sim
           from knowledge_node where project_id=%s and status='active' and embedding is not null
           order by embedding <=> %s::vector limit 1""",
        (vec(emb), project_id, vec(emb)),
    ).fetchone()

    old = None
    if near and near["sim"] >= s.dup_threshold:
        K.link_evidence(c, near["id"], evidence_id)
        return "duplicate", near
    if near and near["sim"] >= s.related_threshold:
        rel = judge(near, cand)
        if rel == "same":
            K.link_evidence(c, near["id"], evidence_id)
            return "duplicate", near
        if rel == "replaces":
            old = near

    patterns = {"forbidden_terms": [t.lower() for t in cand.forbidden_terms[:10]]} if cand.forbidden_terms else None
    node = K.insert_node(
        c, project_id, kind=cand.kind, title=cand.title, body=cand.body, severity=cand.severity,
        source_type=source["type"], source_label=source["label"], source_detail=source.get("detail", ""),
        confidence=cand.confidence, rule_patterns=patterns, embedding=emb,
    )
    K.link_evidence(c, node["id"], evidence_id)
    if old:
        K.supersede(c, old["id"], node["id"])
        return "superseded", node
    return "created", node


def detect_drift(c: Connection, project_id, evidence_id, content: str, label: str) -> list[str]:
    """Cheap, no LLM: does this new message/PR text contain a term a constraint forbids?"""
    rules = c.execute(
        """select id, ref, title, body, coalesce(severity,'medium') as severity, rule_patterns as _patterns
           from knowledge_node where project_id=%s and status='active' and rule_patterns is not null""",
        (project_id,),
    ).fetchall()
    refs = []
    for h in deterministic_hits(content, rules):
        c.execute("insert into drift_alert (evidence_id, constraint_id, details) values (%s,%s,%s)", (evidence_id, h["id"], h["reason"]))
        K.audit(c, project_id, "drift", "A.X.I.S.", f"Possible drift in {label}", note=h["reason"], constraint_ref=h["ref"])
        refs.append(h["ref"])
    return refs
