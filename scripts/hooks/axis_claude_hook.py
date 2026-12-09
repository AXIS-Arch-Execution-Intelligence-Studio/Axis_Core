#!/usr/bin/env python3
"""Claude Code `UserPromptSubmit` hook: ask A.X.I.S. whether the developer's prompt breaks a team rule.

Setup (see README, "Connect a coding agent"): set AXIS_URL and AXIS_KEY in the environment Claude Code runs in.
Standard library only, so it runs with any python3. It NEVER blocks: if A.X.I.S. is slow, down or misconfigured,
it prints nothing and the prompt goes through (the project rule: development is never blocked).

If the prompt conflicts with a rule, it adds context telling Claude to ask the developer the yes/no question
first, and to record the answer with the `axis_record_decision` MCP tool (or POST /rag/decision).
"""
import json
import os
import sys
import urllib.request

TIMEOUT_S = 4.0


def post(path: str, body: dict) -> dict:
    req = urllib.request.Request(
        os.environ["AXIS_URL"].rstrip("/") + path, data=json.dumps(body).encode(), method="POST",
        headers={"Authorization": f"Bearer {os.environ['AXIS_KEY']}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
        return json.load(r)


def build_output(prompt: str, call=post) -> dict | None:
    """-> the hook's JSON answer, or None to stay silent (allow)."""
    try:
        res = call("/rag/check", {"request": prompt[:4000], "agent": "Claude Code"})
    except Exception:  # noqa: BLE001  A.X.I.S. unreachable: allow
        return None
    con = res.get("constraint")
    if res.get("decision") != "confirm" or not con:
        return None
    text = (
        f"A.X.I.S. says this request conflicts with team rule {con['ref']} ({con['severity']}): {con['title']}. {res.get('reason', '')}\n"
        f"Rule: {con['body']}\n"
        f"BEFORE doing anything else, ask the developer this yes/no question and wait for the answer: \"{res.get('question')}\"\n"
        f"Then record the answer with the axis_record_decision tool (constraint_ref=\"{con['ref']}\", approved=true or false, "
        f"request=the original request, check_id=\"{res.get('checkId', '')}\"). If the answer is no, do not do the conflicting part of the request."
    )
    return {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": text}}


def main() -> int:
    if not (os.environ.get("AXIS_URL") and os.environ.get("AXIS_KEY")):
        return 0
    try:
        prompt = json.load(sys.stdin).get("prompt", "")
    except ValueError:
        return 0
    out = build_output(prompt) if prompt.strip() else None
    if out:
        print(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
