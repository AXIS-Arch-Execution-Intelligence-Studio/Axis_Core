"""PROTOTYPE MCP endpoint (JSON-RPC 2.0 over HTTP POST, MCP "streamable HTTP" without streaming) at `/mcp`.

Stand-in until the real FastMCP server exists. It speaks enough of the protocol (initialize, ping,
tools/list, tools/call) for an MCP client to list and call the three A.X.I.S. tools. Auth is the same
developer API key as /rag/*: `Authorization: Bearer axis_live_...`.

Swap-out plan: build the FastMCP server with the same three tools, each one calling the matching function in
`services/agent_tools.py` (`TOOLS` below shows name -> description -> schema -> function). Then delete this file.
"""
import json

from fastapi import APIRouter, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import HTTPException

from ..errors import err
from ..security import require_api_key
from ..services import agent_tools as T

router = APIRouter(tags=["mcp (prototype)"])

PROTOCOL = "2025-03-26"


def _tool(name, description, props, required, fn):
    return {"name": name, "description": description, "fn": fn,
            "inputSchema": {"type": "object", "properties": props, "required": required}}


def _bool(args: dict, name: str) -> bool:
    """Only a real JSON boolean: bool("false") is True, which would log a refusal as an approval."""
    if not isinstance(args[name], bool):
        raise err(422, f"{name} must be true or false (a JSON boolean).")
    return args[name]


_S = {"type": "string"}
TOOLS = {t["name"]: t for t in (
    _tool("axis_get_context", "Get the team's active rules that matter for a task. Call before starting work.",
          {"query": {**_S, "description": "What you are about to do"}, "limit": {"type": "integer", "minimum": 1, "maximum": 20}},
          ["query"], lambda key, a: T.get_context(key, a["query"], int(a.get("limit", 8)), a.get("agent"))),
    _tool("axis_check_request", "Check whether a request breaks a team rule. If decision is 'confirm', ask the developer the returned yes/no question, then call axis_record_decision.",
          {"request": {**_S, "description": "The developer's request"}},
          ["request"], lambda key, a: T.check_request(key, a["request"], a.get("agent"))),
    _tool("axis_record_decision", "Record the developer's yes/no answer to a rule-conflict question.",
          {"constraint_ref": _S, "request": _S, "approved": {"type": "boolean"}, "check_id": _S},
          ["constraint_ref", "request", "approved"],
          lambda key, a: T.record_decision(key, a["constraint_ref"], a["request"], _bool(a, "approved"), a.get("agent"), "mcp", a.get("check_id"))),
)}


def _ok(i, result):
    return {"jsonrpc": "2.0", "id": i, "result": result}


def _error(i, code, message):
    return {"jsonrpc": "2.0", "id": i, "error": {"code": code, "message": message}}


def _handle(msg: dict, key: dict) -> dict | None:
    i, method, params = msg.get("id"), msg.get("method"), msg.get("params") or {}
    if i is None:  # a notification (e.g. notifications/initialized): no reply
        return None
    if method == "initialize":
        return _ok(i, {"protocolVersion": PROTOCOL, "capabilities": {"tools": {}},
                       "serverInfo": {"name": "axis-prototype", "version": "0.1"}})
    if method == "ping":
        return _ok(i, {})
    if method == "tools/list":
        return _ok(i, {"tools": [{k: v for k, v in t.items() if k != "fn"} for t in TOOLS.values()]})
    if method == "tools/call":
        tool = TOOLS.get(params.get("name"))
        if not tool:
            return _error(i, -32602, f"Unknown tool {params.get('name')}.")
        args = params.get("arguments") or {}
        missing = [r for r in tool["inputSchema"]["required"] if r not in args]
        if missing:
            return _error(i, -32602, f"Missing argument(s): {', '.join(missing)}.")
        try:
            out = tool["fn"](key, args)
        except HTTPException as e:  # tool-level failure: report inside the result, as MCP expects
            return _ok(i, {"isError": True, "content": [{"type": "text", "text": str(e.detail)}]})
        return _ok(i, {"content": [{"type": "text", "text": json.dumps(out, default=str)}], "structuredContent": out})
    return _error(i, -32601, f"Method not found: {method}")


@router.post("/mcp")
async def mcp(request: Request, key: dict = Depends(require_api_key)):
    try:
        body = await request.json()
    except ValueError:
        return _error(None, -32700, "Parse error")
    if not isinstance(body, dict):
        return _error(None, -32600, "Batch requests are not supported in the prototype.")
    out = await run_in_threadpool(_handle, body, key)  # tools block (database, embedding, LLM): keep them off the event loop
    return Response(status_code=202) if out is None else out
