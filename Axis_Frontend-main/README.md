# A.X.I.S. Frontend

React + Vite + TypeScript + Tailwind v4 + React Flow + TanStack Query. See [PLAN.md](PLAN.md) for the roadmap and the backend contract.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build
npm run lint
npm test        # normalizers + connectors against fake Slack/GitHub servers
```

Runs on an in-browser mock backend by default (data in `localStorage`). To use the real Core backend (the repo root, one folder up), put `VITE_CORE_API_URL=http://localhost:8000` in `.env.local` and restart; Core then handles sign-in and Slack/GitHub OAuth. Demo login: **ash@acme.ai / axis-demo** (dev builds show a "Use demo account" button).

## Env (all optional)
| Variable | Effect |
| --- | --- |
| `VITE_CORE_API_URL` | Use the real Core backend instead of the mock |
| `VITE_API_MODE=mock` | Force the mock even if a URL is set |
| `VITE_AUTH_BROKER_URL` | Address of the sign-in helper (`http://localhost:8787`) — turns on the real Slack / GitHub popup |
| `VITE_MCP_URL` | MCP endpoint shown on Developer Access |
| `VITE_SLACK_API_URL` / `VITE_GITHUB_API_URL` | Point the connectors at a proxy or test server (dev defaults: Vite `/slack-api` proxy, api.github.com) |

## How it fits together
```
pages/  →  features/*/hooks.ts (TanStack Query)  →  lib/api  (AxisApi contract)
                                                       ├─ mockApi.ts   in-browser backend
                                                       └─ httpApi.ts   Core REST (paths = proposed contract)
lib/sync.ts + lib/connectors/  →  UnifiedEvidence (lib/unified/schema.ts)  →  api.integrations.ingest
```

| Path | What |
| --- | --- |
| `src/pages/` | one file per screen |
| `src/features/` | query/mutation hooks per area; `canvas/drafts.ts` holds unsaved canvas edits |
| `src/lib/api/` | contract, HTTP client (token, refresh on 401, timeouts), mock + HTTP adapters |
| `src/lib/unified/schema.ts` | the single normalized data shape sent to the backend |
| `src/lib/connectors/` | one connector per source: `slack/`, `github/` (each a pure `normalize.ts` + a `connector.ts`), a mock for the mock backend, and `transport.ts` (the injectable `fetch`) |
| `src/lib/sync.ts`, `useSyncScheduler.ts` | the pull pipeline and the 5-minute scheduler |
| `src/lib/oauthPopup.ts` | popup + postMessage handshake for "Connect Slack / GitHub" |
| `src/ui.ts` | toasts and "syncing" flags only — server data is never kept in Zustand |

## Connecting real Slack / GitHub accounts (development)
> Only needed with the mock backend. When `VITE_CORE_API_URL` points at Core, Core does the OAuth and this helper is not used (it can be deleted once Core is deployed).

Users just click **Connect** and sign in on Slack's / GitHub's own page. A small helper in [`dev-oauth/`](dev-oauth/README.md) holds the app secrets so the frontend never does:
```bash
npm run broker:init   # once: creates dev-oauth/.env with a fresh encryption key; then add the Slack / GitHub client ID + secret
npm run broker        # keep running
echo VITE_AUTH_BROKER_URL=http://localhost:8787 > .env.local   # then restart npm run dev
```
Setup steps for the Slack app and GitHub OAuth App are in `dev-oauth/README.md`.

### Without the helper (quick token test)
With the mock backend running, open a project → Integrations → *Connect*, expand **Use an access token instead (development)**, paste a token and press *Verify*. The token lives in this browser tab only. Slack needs `channels:read, groups:read, channels:history, groups:history, users:read`; GitHub needs read access to metadata, pull requests and issues. In production, Core issues short-lived tokens through OAuth and this field does not appear.
