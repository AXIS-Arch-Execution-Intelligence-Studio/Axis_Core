"""evidence / chunks -> rules (create, de-duplicate, supersede) + drift alerts."""
import re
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
        K.link_evidence(c, near["id"], evidence_id, cand.quote)
        return "duplicate", near
    if near and near["sim"] >= s.related_threshold:
        rel = judge(near, cand)
        if rel == "same":
            K.link_evidence(c, near["id"], evidence_id, cand.quote)
            return "duplicate", near
        if rel == "replaces":
            old = near

    patterns = {"forbidden_terms": [t.lower() for t in cand.forbidden_terms[:10]]} if cand.forbidden_terms else None
    node = K.insert_node(
        c, project_id, kind=cand.kind, title=cand.title, body=cand.body, severity=cand.severity,
        source_type=source["type"], source_label=source["label"], source_detail=source.get("detail", ""),
        confidence=cand.confidence, rule_patterns=patterns, embedding=emb,
    )
    K.link_evidence(c, node["id"], evidence_id, cand.quote)
    if old:
        K.supersede(c, old["id"], node["id"])
        return "superseded", node
    return "created", node


def detect_drift(c: Connection, project_id, pr_check_id, content: str, path: str | None = None, line: int | None = None) -> list[str]:
    """Cheap, no LLM: does this pull request text contain a term a constraint forbids? One drift_alert per violated constraint."""
    rules = c.execute(
        """select id, ref, title, body, coalesce(severity,'medium') as severity, rule_patterns as _patterns
           from knowledge_node where project_id=%s and status='active' and rule_patterns is not null""",
        (project_id,),
    ).fetchall()
    refs = []
    for h in deterministic_hits(content, rules):
        c.execute(
            """insert into drift_alert (project_id, pr_check_id, node_id, path, line, details, severity)
               values (%s,%s,%s,%s,%s,%s,%s)""",
            (project_id, pr_check_id, h["id"], path, line, h["reason"], h.get("severity") or "medium"),
        )
        refs.append(h["ref"])
    return refs


def pr_number_of(external_id: str, meta: dict) -> int | None:
    """The pull request number: from the item's meta (number / prNumber) or the trailing digits of its external id."""
    for k in ("number", "prNumber", "pr_number"):
        if str(meta.get(k, "")).isdigit():
            return int(meta[k])
    m = re.search(r"(\d+)$", external_id or "")
    return int(m.group(1)) if m else None


def check_pull_request(c: Connection, project_id, source_id, external_id: str, meta: dict, content: str) -> list[str]:
    """One pr_check per (source, PR number, head sha); drift alerts hang off it. Returns the violated constraint refs."""
    number = pr_number_of(external_id, meta)
    if number is None:
        return []
    sha = str(meta.get("headSha") or meta.get("head_sha") or meta.get("sha") or "")[:64]
    pc = c.execute(
        """insert into pr_check (project_id, source_id, pr_number, head_sha, status) values (%s,%s,%s,%s,'running')
           on conflict (source_id, pr_number, head_sha) do update set status='running', finished_at=null returning id""",
        (project_id, source_id, number, sha),
    ).fetchone()
    c.execute("delete from drift_alert where pr_check_id=%s and status='open'", (pc["id"],))      # a re-run replaces the open alerts
    line = meta.get("line")
    refs = detect_drift(c, project_id, pc["id"], content, meta.get("path"), int(line) if str(line or "").isdigit() else None)
    c.execute("update pr_check set status='done', finished_at=now() where id=%s", (pc["id"],))
    return refs
