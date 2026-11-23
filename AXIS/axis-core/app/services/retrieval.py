"""Finding the right rules for a request: vector search + keyword search + graph neighbours."""
import re

from psycopg import Connection

from ..db import vec
from ..embeddings import embed_one
from .knowledge import iso

_STOP = set("a an the and or of to in on for with is are be this that it as at by from we you i not do does did can could should would will "
            "add make use using new create build write implement code please need want help into out up".split())


def tsquery_from_text(text: str, max_terms: int = 12) -> str:
    """'Use Redis for sessions!' -> 'redis | sessions'. Only letters/digits survive, so user text can never
    break (or inject into) the tsquery syntax."""
    seen, out = set(), []
    for tok in re.findall(r"[A-Za-z][A-Za-z0-9_]{2,}", text.lower()):
        if tok in _STOP or tok in seen:
            continue
        seen.add(tok)
        out.append(tok)
        if len(out) >= max_terms:
            break
    return " | ".join(out)


def search(c: Connection, project_id, query: str, limit: int = 8) -> list[dict]:
    """Hybrid (vector + keyword, fused by RRF) then pull one hop of the trace graph."""
    emb = vec(embed_one(query))
    c.execute("select set_config('hnsw.iterative_scan', 'relaxed_order', true)")  # keep filtering by project from starving the index
    rows = c.execute(
        """select s.node_id, s.score, s.similarity, n.ref, n.kind, n.title, n.body, coalesce(n.severity,'medium') as severity,
                  n.source_type, n.source_label, n.source_detail, n.rule_patterns
           from hybrid_search_nodes(%s, %s::vector, %s, %s) s join knowledge_node n on n.id = s.node_id
           order by s.score desc""",
        (project_id, emb, tsquery_from_text(query), limit),
    ).fetchall()
    ids = [r["node_id"] for r in rows]
    related: dict = {}
    if ids:
        for l in c.execute(
            """select t.source_node_id, t.target_node_id, t.link_type, o.ref as other_ref, o.title as other_title, o.status as other_status
               from trace_link t
               join knowledge_node o on o.id = case when t.source_node_id = any(%s) then t.target_node_id else t.source_node_id end
               where t.source_node_id = any(%s) or t.target_node_id = any(%s)""",
            (ids, ids, ids),
        ).fetchall():
            me = l["source_node_id"] if l["source_node_id"] in ids else l["target_node_id"]
            direction = "out" if l["source_node_id"] == me else "in"
            related.setdefault(me, []).append(
                {"link": l["link_type"], "direction": direction, "ref": l["other_ref"], "title": l["other_title"], "status": l["other_status"]}
            )
    return [
        {
            "id": str(r["node_id"]), "ref": r["ref"], "kind": r["kind"], "title": r["title"], "body": r["body"],
            "severity": r["severity"], "score": round(float(r["score"]), 5), "similarity": round(float(r["similarity"]), 4),
            "source": {"type": r["source_type"], "label": r["source_label"], "detail": r["source_detail"]},
            "related": related.get(r["node_id"], []),
            "_patterns": r["rule_patterns"],
        }
        for r in rows
    ]
