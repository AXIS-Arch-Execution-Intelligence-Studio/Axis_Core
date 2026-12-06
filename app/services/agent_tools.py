"""The three things a coding agent can do, as plain functions.

Both front doors call these: the HTTP endpoints in `routers/rag.py` and the MCP endpoint in `routers/mcp.py`.
When the real FastMCP server is built, register these same functions as its tools; no logic has to move.
`key` is the dict returned by `security.require_api_key` (api_key_id, project_id, label).
"""
from ..db import conn
from ..errors import err
from . import knowledge as K
from . import linter, retrieval


def _public(n: dict) -> dict:
    return {k: v for k, v in n.items() if not k.startswith("_")}


def get_context(key: dict, query: str, limit: int = 8, agent: str | None = None) -> dict:
    """'Give me the rules that matter for this task.'"""
    with conn() as c:
        nodes = retrieval.search(c, key["project_id"], query, limit)
        K.audit(c, key["project_id"], "context", agent or key["label"], query[:500],
                note=f"Returned {len(nodes)} rules: {', '.join(n['ref'] for n in nodes)}" if nodes else "No rules matched.",
                api_key_id=key["api_key_id"])
    return {"rules": [_public(n) for n in nodes]}


def check_request(key: dict, request: str, agent: str | None = None) -> dict:
    """'Does this request break a rule?' -> allow, or confirm (the agent then asks the developer yes/no)."""
    with conn() as c:
        cands = retrieval.search(c, key["project_id"], request, 8)
    res = linter.check(request, cands)
    out = {"decision": res["decision"], "reason": res["reason"], "degraded": res["degraded"], "constraint": None, "question": None}
    if res["constraint"]:
        con = _public(res["constraint"])
        out["constraint"] = {"ref": con["ref"], "title": con["title"], "body": con["body"], "severity": con["severity"], "source": con["source"]}
        out["question"] = f"This conflicts with {con['ref']}: {con['title']}. {res['reason']} Proceed anyway?".replace("  ", " ")
    return out


def record_decision(key: dict, constraint_ref: str, request: str, approved: bool, agent: str | None = None, channel: str = "mcp") -> dict:
    """The developer answered the yes/no question. Recorded against THEIR api key."""
    with conn() as c:
        node = c.execute("select id from knowledge_node where project_id=%s and ref=%s", (key["project_id"], constraint_ref)).fetchone()
        if not node:
            raise err(404, "Constraint not found.")
        c.execute("insert into hitl_decision (constraint_id, api_key_id, request, approved, channel, agent) values (%s,%s,%s,%s,%s,%s)",
                  (node["id"], key["api_key_id"], request, approved, channel[:50], (agent or key["label"])[:255]))
        K.audit(c, key["project_id"], "hitl", agent or key["label"], request[:500], constraint_ref=constraint_ref,
                approved=approved, api_key_id=key["api_key_id"])
    return {"recorded": True}
