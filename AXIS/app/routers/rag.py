"""Endpoints for the MCP server (the developers' coding agents). Auth = API key, not a login."""
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..db import conn
from ..security import require_api_key
from ..services import knowledge as K
from ..services import linter, retrieval

router = APIRouter(prefix="/rag", tags=["rag (agents)"])


def _public(n: dict) -> dict:
    return {k: v for k, v in n.items() if not k.startswith("_")}


class ContextIn(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    limit: int = Field(default=8, ge=1, le=20)
    agent: str | None = None


@router.post("/context")
def context(body: ContextIn, key: dict = Depends(require_api_key)):
    """'Give me the rules that matter for this task.'"""
    with conn() as c:
        nodes = retrieval.search(c, key["project_id"], body.query, body.limit)
        K.audit(c, key["project_id"], "context", body.agent or key["label"], body.query[:500],
                note=f"Returned {len(nodes)} rules: {', '.join(n['ref'] for n in nodes)}" if nodes else "No rules matched.", api_key_id=key["api_key_id"])
    return {"rules": [_public(n) for n in nodes]}


class CheckIn(BaseModel):
    request: str = Field(min_length=1, max_length=4000)
    agent: str | None = None


@router.post("/check")
def check(body: CheckIn, key: dict = Depends(require_api_key)):
    """'Does this request break a rule?' -> allow, or confirm (the agent then asks the developer yes/no)."""
    with conn() as c:
        cands = retrieval.search(c, key["project_id"], body.request, 8)
    res = linter.check(body.request, cands)
    out = {"decision": res["decision"], "reason": res["reason"], "degraded": res["degraded"], "constraint": None, "question": None}
    if res["constraint"]:
        con = _public(res["constraint"])
        out["constraint"] = {"ref": con["ref"], "title": con["title"], "body": con["body"], "severity": con["severity"], "source": con["source"]}
        out["question"] = f"This conflicts with {con['ref']}: {con['title']}. {res['reason']} Proceed anyway?".replace("  ", " ")
    return out


class DecisionIn(BaseModel):
    constraint_ref: str
    request: str = Field(min_length=1, max_length=4000)
    approved: bool
    agent: str | None = None
    channel: str = "mcp"


@router.post("/decision", status_code=201)
def decision(body: DecisionIn, key: dict = Depends(require_api_key)):
    """The developer answered the yes/no question. Recorded against THEIR api key."""
    with conn() as c:
        node = c.execute("select id from knowledge_node where project_id=%s and ref=%s", (key["project_id"], body.constraint_ref)).fetchone()
        if not node:
            from ..errors import err
            raise err(404, "Constraint not found.")
        c.execute("insert into hitl_decision (constraint_id, api_key_id, request, approved, channel, agent) values (%s,%s,%s,%s,%s,%s)",
                  (node["id"], key["api_key_id"], body.request, body.approved, body.channel[:50], (body.agent or key["label"])[:255]))
        K.audit(c, key["project_id"], "hitl", body.agent or key["label"], body.request[:500], constraint_ref=body.constraint_ref,
                approved=body.approved, api_key_id=key["api_key_id"])
    return {"recorded": True}
