"""The semantic linter: does this request break a rule?  (the "yes/no question" in A.X.I.S.)

Fast path : a rule's forbidden_terms appear in the request  -> violation (no LLM, instant).
Slow path : ask Gemini about the top rules (hard timeout ~3.5 s).
Failure   : never block the developer. We return decision='allow' with degraded=True.
"""
import re
from typing import Literal

from pydantic import BaseModel

from ..config import get_settings
from ..llm import LLMError, generate_json


class Verdict(BaseModel):
    violates: bool
    constraint_ref: str | None = None
    reason: str = ""


def deterministic_hits(request: str, rules: list[dict]) -> list[dict]:
    low = request.lower()
    hits = []
    for r in rules:
        terms = ((r.get("_patterns") or {}).get("forbidden_terms")) or []
        for t in terms:
            t = str(t).strip().lower()
            if t and re.search(r"(?<![a-z0-9])" + re.escape(t) + r"(?![a-z0-9])", low):
                hits.append({**r, "reason": f"The request contains '{t}', which this rule forbids."})
                break
    return hits


def llm_check(request: str, rules: list[dict]) -> Verdict | None:
    if not rules:
        return None
    listing = "\n".join(f"- {r['ref']} [{r['severity']}] {r['title']}: {r['body']}" for r in rules)
    prompt = (
        "A developer asked a coding agent to do the following:\n"
        f"REQUEST: {request[:1500]}\n\nThese are the team's ACTIVE rules:\n{listing}\n\n"
        'Does the request clearly violate ONE of the rules? Be strict: only say true when the request would break the rule.\n'
        'Return JSON {"violates": bool, "constraint_ref": "<ref or null>", "reason": "<one sentence>"}'
    )
    try:
        v = generate_json(prompt, Verdict, timeout=get_settings().check_timeout_s)
    except LLMError:
        return None
    if v.violates and v.constraint_ref not in {r["ref"] for r in rules}:
        return None  # the model made up a rule id: ignore it
    return v


Decision = Literal["allow", "confirm"]


def check(request: str, candidates: list[dict]) -> dict:
    """-> {decision, constraint?, reason, degraded}"""
    hits = deterministic_hits(request, candidates)
    if hits:
        top = sorted(hits, key=lambda r: {"high": 0, "medium": 1, "low": 2}[r["severity"]])[0]
        return {"decision": "confirm", "constraint": top, "reason": top["reason"], "degraded": False}
    v = llm_check(request, candidates[:5])
    if v is None:
        return {"decision": "allow", "constraint": None, "reason": "", "degraded": bool(candidates)}
    if v.violates:
        con = next(r for r in candidates if r["ref"] == v.constraint_ref)
        return {"decision": "confirm", "constraint": con, "reason": v.reason, "degraded": False}
    return {"decision": "allow", "constraint": None, "reason": "", "degraded": False}
