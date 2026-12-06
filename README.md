# A.X.I.S. Core (FastAPI + Supabase + pgvector)

The Core back-end of A.X.I.S.: accounts, projects, canvases, rules, developer API keys, Slack/GitHub OAuth,
document upload and the `/rag/*` endpoints used by developers' coding agents.
The React app is kept in `Axis_Frontend-main/` (git-ignored, not part of this repo) and talks only to this service.

## Run it

```bash
python3 -m venv .venv && source .venv/bin/activate   # if the folder was moved, delete .venv first (venvs hold absolute paths)
pip install -r requirements.txt
cp .env.example .env            # fill in the Supabase / Gemini / OAuth values (the app reads it automatically; real env vars override it)
```

1. Supabase dashboard: enable the `vector` extension. Optionally turn off "Allow new users to sign up" (see *Accounts*).
2. Run `supabase/migrations/0001..0005` in order (SQL editor or `supabase db push`).
3. In `.env`, URL-encode special characters in the `DATABASE_URL` password (`@` becomes `%40`).
4. Generate `TOKEN_VAULT_KEY`: `python3 -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())"`.

```bash
uvicorn app.main:app --reload --port 8000
curl localhost:8000/health        # interactive API docs: http://localhost:8000/docs
```

If you have the frontend, start it with `VITE_CORE_API_URL=http://localhost:8000` (see `Axis_Frontend-main/README.md`).

## Tests

No Supabase, Gemini or Slack account needed: the suite uses fake servers and a local Postgres 16 with pgvector
(see `tests/conftest.py`, variable `TEST_PG`).

```bash
docker run -d --name axis-test-pg -e POSTGRES_HOST_AUTH_METHOD=trust -p 5544:5432 pgvector/pgvector:pg16
TEST_PG='postgresql://postgres@127.0.0.1:5544/{db}' EMBEDDER=hash python3 -m pytest tests
```

## Accounts and API keys

- **Leads / managers** have accounts (Supabase Auth) and use the web app. `POST /auth/signup` is currently public and
  creates a new, empty organization per sign-up; disabling sign-ups in the Supabase dashboard does NOT stop it,
  because Core creates users through the admin API. A lead adds a colleague to the same organization with `POST /auth/members`.
- **Developers have no accounts.** A lead creates an API key per developer in the app (Developer Access) or with
  `POST /projects/{pid}/keys`. The secret (`axis_live_...`) is shown once; only its hash and last 4 characters are stored.
  Revoke with `POST /projects/{pid}/keys/{id}/revoke`. Maximum 10 active keys per project.
- A developer's agent authenticates with `Authorization: Bearer axis_live_...` on the agent endpoints:

```bash
curl -X POST localhost:8000/rag/context -H "Authorization: Bearer $AXIS_KEY" -H 'content-type: application/json' -d '{"query":"add a payments endpoint"}'
curl -X POST localhost:8000/rag/check   -H "Authorization: Bearer $AXIS_KEY" -H 'content-type: application/json' -d '{"request":"store passwords in plain text"}'
```

`/rag/check` returns `allow` or `confirm` (plus a yes/no `question`); the agent reports the answer to `/rag/decision`.

## MCP prototype

`POST /mcp` is a stand-in for the future FastMCP server (JSON-RPC 2.0 over HTTP: `initialize`, `ping`, `tools/list`, `tools/call`).
It has three tools, `axis_get_context`, `axis_check_request` and `axis_record_decision`, and uses the same `Authorization: Bearer axis_live_...` key.

```bash
curl -X POST localhost:8000/mcp -H "Authorization: Bearer $AXIS_KEY" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"axis_check_request","arguments":{"request":"store passwords in plain text"}}}'
```

The tool logic lives in `app/services/agent_tools.py` and is shared with `/rag/*`. To swap in FastMCP, register those three functions as its
tools and delete `app/routers/mcp.py`. The frontend's Developer Access snippets still show `http://localhost:8443/mcp`; use `http://localhost:8000/mcp` for the prototype.

## Status

- Done: everything above, rule extraction from documents and Slack/GitHub evidence, supersession, drift, audit log.
- Not built yet: the real FastMCP server described in the project plan. Today agents use `/rag/*` or the `/mcp` prototype above.
- Not covered by automated tests: real Gemini output, real Slack/GitHub OAuth, real Supabase Auth.

## Notes
- Check your setup any time with `python scripts/check_env.py` inside the activated venv (prints no secrets).
- Supabase free projects pause after about a week without activity; resume it from the dashboard if the app can't reach the database.
- The database must be UTF-8 (Supabase is).
- `GEMINI_MODEL` must be a model id that exists for your key: check Google AI Studio.
- Use the Session pooler (5432) or Direct connection for `DATABASE_URL`.
- Local-only agent notes live in `axis-agent-context/` and are git-ignored.
