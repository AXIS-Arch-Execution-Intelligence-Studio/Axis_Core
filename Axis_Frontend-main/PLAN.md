# A.X.I.S. Frontend — Map & Task Plan  (rev 9)

Target folder: `E:\Fyp Development\Fyp_Frontend` (empty today).
Sources read: `F26-078.pdf` (report), `Fyp/Fyp` (demo: `frontend/`, `backend/`, `mcp-server/`, `DEMO.md`).
UI reference: the demo `frontend/` (follows the Figma: same tokens, same screens as report §4.8). **Figma still needs access — see D1.**

**Decisions locked in (your answers)**
- Frontend talks to **one** backend: the **Core backend (MCP + Supabase)**. It never touches Supabase directly.
- The RAG backend (vectorize + store) and Supabase sit **behind Core**; Core manages converting/forwarding everything.
- Scope for now: **Slack + GitHub only**.
- Stack: demo's (Vite + React + TS + Tailwind v4 + React Flow + Zustand + React Router), **no `supabase-js`**.
- Connectors work like "open a link → authorize → come back", not pasted tokens.

**Added in rev 4 (your latest asks)**
- **Pull every 5 minutes, from the frontend.** A scheduler runs each connected, active source on a 5-min timer (+ small random jitter), with a manual "Sync now". Honest limit: pulls only happen while the app is open (or the Tauri app runs in the tray). If you later need syncing while closed, Core must pull.
- **Professional connect popups.** "Connect" opens a real OAuth **popup window** (centered, ~520×680) pointing at the provider's consent page via Core, and the app waits for a `postMessage` from the callback page. Inside the app, a clean step modal (Authorize → Choose sources → Done) with loading, error and success states. In mock mode a local fake consent page stands in for Slack/GitHub so the mechanism is tested end-to-end now.
- **Less is more.** Every screen is trimmed to the data and text a Technical Lead actually needs. Removed: Jira, Billing, Org, Agent Sandbox, marketing-style blurbs, the dataflow topology strip, decorative stats, and the demo-backend sync layer.

**Update (Nov 2026):** the Core backend now exists in the repo root (`..`) (auth, projects, canvases, keys, OAuth, ingest, `/rag/*`); set `VITE_CORE_API_URL` to use it. The FastMCP server is still missing, so the `VITE_MCP_URL` default (`localhost:8443/mcp`) has no server behind it. The `E:\` path above is from the original machine.

**Status (rev 9):** Phases 1–5 done, plus the **sign-in helper** (`dev-oauth/`): "Connect" now opens the provider's real sign-in page and the user never types a key or token. The helper holds the Slack/GitHub client secrets (its own git-ignored `.env`), trades the one-time code for a token, stores it encrypted, and implements the same `authorize / status / token-lease / disconnect` calls Core will — so it is deleted when Core exists. Verified with 50 tests and a full browser run against fake providers. **Not yet run against real Slack/GitHub** (needs your OAuth app credentials: `dev-oauth/README.md`). Open: Phase 6 (graph, MCP polish, Tauri).

---

## 1. Big picture

```
                 ┌──────────────────── Fyp_Frontend (React + Vite, later Tauri) ───────────────────┐
                 │                                                                                 │
 Slack ────────► │ Connector: Slack ─┐                                                             │
 (@slack/web-api)│                   ├─► normalize ─► UnifiedEvidence[] ─► batch/dedupe/cursor ─┐   │
 GitHub ───────► │ Connector: GitHub ┘                                                          │   │
 (octokit)       │                                                                              ▼   │
                 │ UI screens ◄── TanStack Query ◄── coreApi (single typed REST client) ────────┼───┼──► CORE BACKEND (MCP + Supabase)
                 │ Login · Dashboard · Canvases · Integrations ·                                │   │     auth, projects, API keys, audit/HITL,
                 │ Knowledge · Access/MCP · Settings · Audit                                    │   │     OAuth callbacks + token storage,
                 └─────────────────────────────────────────────────────────────────────────────┴───┘     meaningful info (rules/decisions), MCP
                                                                                                              │            │
                                                                                          (internal, not our job)           ▼
                                                                                              RAG BACKEND            SUPABASE
                                                                                          vectorize + store     auth + relational data

                                                                         Core ──MCP──► Claude Code / Cursor / Antigravity
```

**Rules that keep the frontend simple**
1. **One shape in, one shape out.** Slack and GitHub payloads are converted to `UnifiedEvidence` *inside the connector* and never leak into UI or API code.
2. **UI never imports Slack/GitHub libraries directly.** It calls hooks (`useProjects`, `useIntegrations`, `useSync`…). Swap mock ↔ real by changing one adapter.
3. **One API surface: `coreApi`.** Auth (login/signup/refresh), projects, keys, ingest, rules, audit all go to Core. If RAG ever needs a direct call, add a second client without touching screens.
4. **The frontend holds no secrets.** OAuth client secrets and long-lived tokens live in Core; the frontend only gets a short-lived session token and (for pulling data) short-lived provider access.

---

## 2. Unified data structure (the contract with Core)

Mirrors report tables 4.17 Integration, 4.18 Source, 4.19 Evidence. Embeddings are computed behind Core, never by the frontend.

```ts
type Provider = 'slack' | 'github'

interface UnifiedSource {                 // → Source table
  provider: Provider
  externalId: string                      // Slack channel id / GitHub repo id
  kind: 'slack_channel' | 'github_repo'
  name: string                            // "#arch-decisions" / "acme/syntropy-core"
  isActive: boolean
  lastSyncedAt: string | null
}

interface UnifiedEvidence {               // → Evidence table
  provider: Provider
  sourceExternalId: string
  externalId: string                      // Slack "channel:ts" / GitHub node_id  (idempotency key)
  evidenceType: 'message' | 'thread_reply' | 'pull_request' | 'pr_review'
              | 'pr_comment' | 'issue' | 'issue_comment'
  author: { externalId: string; name: string; handle?: string } | null
  content: string                         // plain text, markup stripped
  url: string | null                      // permalink to the original
  itemStatus: 'open' | 'closed' | 'merged' | 'edited' | 'deleted' | 'active'
  parentExternalId: string | null         // thread / PR / issue
  createdAt: string                       // ISO
  updatedAt: string | null
  meta: Record<string, unknown>           // labels, reactions, review state…
}

interface IngestBatch {                   // POST to Core
  projectId: string
  provider: Provider
  source: UnifiedSource
  items: UnifiedEvidence[]
  cursor: string | null                   // Slack oldest-ts / GitHub `since`
  fetchedAt: string
}
```

Core upserts on `(source, externalId)` → re-sending is safe.

---

## 3. How "Connect Slack / GitHub" works (D2)

Yes — the connector is an open-link OAuth flow. The frontend never sees the client secret.

```
 [Connect Slack] click
      │ 1. GET  core /integrations/slack/authorize?project=…   → { url }
      ▼
 open url in system browser (Tauri opener / new tab)  ──►  Slack/GitHub consent page (read-only scopes)
      ▼
 provider redirects to  core /integrations/slack/callback   → Core swaps code→token, stores it ENCRYPTED, links to project
      ▼
 frontend learns it's done (deep link back to the app, or poll GET /integrations until connected)
      ▼
 2. GET core /integrations/slack/sources     → channels / repos to pick from   → user picks → PUT /integrations
      ▼
 3. Sync:  POST core /integrations/slack/token-lease → short-lived access token (kept in memory only)
           connector (JS lib) fetches new items since cursor → normalize → POST /ingest
```

- Step 3 is the one assumption: you want the **JS libraries to do the pulling in the frontend**, so Core hands out a short-lived token per sync. If you'd rather have Core pull by itself, the connectors shrink to just the "authorize + pick sources + sync now" UI, and the normalizer moves server-side.
- Until Core's OAuth endpoints exist, dev fallback: paste a Slack token / GitHub PAT in the connect dialog (feature-flagged off in release builds).

---

## 4. Screen map (what to copy → what data it needs)

Endpoint names come from the demo API where one exists; **new** = Core still needs it.

| Route | Screen (report §) | Reads | Writes | Core endpoint |
| --- | --- | --- | --- | --- |
| `/login`, `/register` | Log In / Sign Up (4.8.1–2) | session | login / signup / logout | **new** `POST /auth/login`, `/auth/signup`, `/auth/refresh`, `/auth/logout` |
| `/` | Dashboard (4.8.3) | projects | create / delete project | `PUT/DELETE /projects/{id}` (+ list **new**) |
| `/p/:id/structural` | Structural canvas (4.8.4) | nodes, edges, versions, generated constraints | save version | `PUT /projects/{id}` + `/knowledge` |
| `/p/:id/developmental` | Developmental canvas (4.8.5) | stages, edges | save flow (cycle check client-side) | `PUT /projects/{id}/stages` |
| `/p/:id/integrations` | Integration Hub (4.8.6) | integrations, sources, last sync | connect, pick sources, sync now, disconnect | **new** `/integrations/*`, `/ingest`, token-lease |
| `/p/:id/knowledge` | Knowledge Hub & Docs (4.8.7) | docs, rules, trace graph | upload SRS (PDF/DOCX/MD) | **new** `/documents`; rules/graph read |
| `/p/:id/access` | Developer Access & MCP (4.8.8) | API keys (hashed server-side) | generate / revoke key | `POST /keys`, `/keys/{id}/revoke` |
| `/p/:id/settings` | Project Settings & Danger Zone (4.8.9) | project | rename, delete | `PUT/DELETE /projects/{id}` |
| `/audit` | Audit & History (FR 4.2.5) | HITL decisions | — | `GET /projects/{id}/audit` |

Dropped for now: Jira, Billing, Org. Agent Sandbox kept behind a flag only. The IDE yes/no dialog (4.8.10) lives in the coding agent.

---

## 4b. Auth contract for Core (what the frontend sends and expects)

| Call | Request | Success | Failure the UI handles |
| --- | --- | --- | --- |
| `POST /auth/signup` | `{ name, email, password }` | `201 { accessToken, refreshToken }` (user is signed in) | `409` email taken → "An account with this email already exists." · `422` weak password |
| `POST /auth/login` | `{ email, password }` | `200 { accessToken, refreshToken }` | `401`/`400` → "Incorrect email or password entered." |
| `POST /auth/refresh` | `{ refreshToken }` | `200 { accessToken, refreshToken }` (rotated) | `401` → session ends, user returns to login |
| `GET /auth/me` | bearer token | `200 { name, email, role }` | `401` → treated as signed out |
| `POST /auth/logout` | bearer token | `204` | ignored (local session is cleared regardless) |

Every other route takes `Authorization: Bearer <accessToken>`. On a `401` the client refreshes once (shared across parallel requests) and retries; if that fails it clears the session and shows "Your session expired. Please sign in again." Passwords are hashed server-side (Core/Supabase); the frontend only enforces the 8-character minimum for fast feedback and the server must enforce it too. Use-case wording comes from report tables 4.1 and 4.2.

---

## 6b. How the connectors behave (and their limits)

| | Slack | GitHub |
| --- | --- | --- |
| Library | `@slack/web-api` v8 (own `fetch` injected) | `@octokit/rest` |
| Account shown | workspace address from `auth.test` | `github.com/<login>` |
| Choices offered | public + private channels (`conversations.list`) | repos the token can see (`/user/repos`) |
| What is read | channel history, thread replies, author names, @mentions | pull requests, issues, PR reviews with text, inline + conversation comments |
| Skipped | joins/leaves/topic changes, empty text | bots, bare approvals, empty comments |
| Resume point (cursor) | newest message `ts` | time the pull started |
| Re-reads | 3 days before the cursor (new replies on old threads) | everything updated since the cursor |
| First pull | last 30 days | last 30 days |
| Rate limits | SDK waits `Retry-After` and retries (3 tries) | waits up to 30 s once; longer is reported, retried next cycle |

- **Idempotent:** every item has a stable `externalId`; Core upserts on `(source, externalId)`, so re-sent items are harmless.
- **Failure handling:** one failing source does not stop the others; a rejected token stops syncing for that integration (card shows "Connect again"); sends to Core retry 3 times on network/5xx errors; the scheduler waits 1 minute after a failed pull.
- **Limits:** history paging is capped (25 pages × 200 messages per source per pull); at most 50 active threads and 30 pull requests (for reviews) are expanded per pull; Slack file attachments and compressed responses are not read.
- **Slack and CORS:** Slack's Web API does not answer browser requests. Development uses a Vite proxy (`/slack-api`); the Tauri build must set `transport.fetch` (src/lib/connectors/transport.ts) to the Tauri HTTP plugin's `fetch`, or point `VITE_SLACK_API_URL` at a proxy. GitHub's API allows browser requests.
- **Browser shims:** the Slack SDK is written for Node; `src/shims/` and `vite.config.ts` provide tiny stand-ins for the few Node modules it touches (browser builds only).
- **Real connectors are lazy-loaded** (Slack ≈ 68 KB, GitHub ≈ 110 KB) so the app starts without them.

---

## 5. Open items

| # | Item | Status |
| --- | --- | --- |
| **D1** | Figma access | **You provide.** Easiest: sign in to Figma in the in-app browser pane and tell me when done (I won't handle your password), or export the frames as PNG/PDF into `Fyp_Frontend/design/`. Not blocking Phase 1; it gates the compare pass (1.5). |
| D2 | Connector flow | Decided: open-link OAuth (§3). One assumption to confirm: frontend pulls with short-lived tokens leased from Core. |
| D3 | Scope | Decided: Slack + GitHub only. |
| D4 | Stack | Decided: demo stack, no Supabase client. |
| D5 | Supabase access | Decided: only Core talks to Supabase. |
| Q1 | RAG / extraction | Decided: Core manages conversion; frontend only sends evidence to Core and reads rules/graph from Core. |

---

## 6. Task list

### Phase 0 — Prerequisites (you)
- [ ] Figma access (D1)
- [ ] Core backend URL → `VITE_CORE_API_URL` (demo's combined API was `http://localhost:8787`)
- [ ] Core's list of routes + auth format (what login returns: token shape, expiry, refresh)
- [ ] Slack app (client id, scopes `channels:read, channels:history, groups:read, users:read`, redirect URL → Core) and GitHub OAuth/App — registered by whoever owns Core, test workspace + test repo

### Phase 1 — Scaffold + copy the UI (visual only, hardcoded data)
- [x] 1.1 Vite + React + TS app in `Fyp_Frontend`; Tailwind v4, fonts (Inter, JetBrains Mono), `lint`/`build` scripts
- [x] 1.2 Port design tokens (bg `#0A0F0D`, accent `#10B981`…), `ui.tsx` primitives, `icons.tsx`, `Layouts.tsx`
- [x] 1.3 Port screens in order: Auth → Dashboard → Structural → Developmental → Integrations (Slack + GitHub only) → Knowledge → Access → Settings → Audit
- [x] 1.4 Port seed data as `src/mocks/*` (app runs with no backend)
- [x] 1.5 Visual pass vs Figma; fix spacing/typography differences
- ✅ Done when: every route renders and is clickable on mock data, `npm run build` is clean.

### Phase 2 — Architecture seams
- [x] 2.1 Folders: `src/{app,pages,components,features/{auth,projects,canvas,integrations,knowledge,access,audit},lib/{api,connectors,unified},mocks}`
- [x] 2.2 `lib/unified/schema.ts` — zod schemas for §2 (single source of truth, shared with the Core team)
- [x] 2.3 `coreApi`: typed fetch wrapper (base URL, bearer token, error mapping, timeouts, retry on 401 via refresh)
- [x] 2.4 Data hooks over TanStack Query with `mock` and `http` adapters chosen by env
- [x] 2.5 Split store: Zustand for UI/canvas drafts only; server data out of it

### Phase 3 — Auth (through Core)
- [x] 3.1 Login / Sign Up forms → `coreApi` auth endpoints; use-case error copy ("Invalid email or password", duplicate email…)
- [x] 3.2 Token storage + refresh; `RequireAuth` guard; logout; expired session → login with return path
- [ ] 3.3 (With Tauri, Phase 6) move tokens from localStorage to secure storage

### Phase 4 — Core wiring (non-integration)
- [x] 4.1 Projects CRUD (dashboard, settings, danger zone)
- [x] 4.2 Structural canvas save → version + generated constraints; load history
- [x] 4.3 Developmental canvas save → stages + cycle error ("The development order cannot contain a cycle.")
- [x] 4.4 API keys: generate (secret shown once), list (prefix + last4), revoke
- [x] 4.5 Audit/HITL log with filters
- [x] 4.6 Document upload (PDF/DOCX/MD, size limit, failure states per use case 4.8)
- [x] 4.7 Offline banner (only while Core is unreachable): unsaved canvas edits are kept, requests retry on their own

### Phase 5 — Slack + GitHub connectors (main goal)
- [x] 5.1 `Connector` interface: `authorizeUrl()`, `listSources()`, `fetchSince(source, cursor) → UnifiedEvidence[]`, `disconnect()`
- [x] 5.2 Connect UI: open link → wait for callback/poll → pick sources → start monitoring (errors: "Slack workspace was not connected", "Select at least one channel to monitor", "already connected to another project")
- [x] 5.3 **Slack connector** (`@slack/web-api`): `conversations.list`; `conversations.history` + `conversations.replies`; `users.info` cache; strip mrkdwn; permalinks
- [x] 5.4 **GitHub connector** (`octokit`): repos; pulls, reviews, review comments, issues, issue comments; pagination; ETag / `since`
- [x] 5.5 Normalizers + unit tests on recorded fixtures (where the bugs hide)
- [x] 5.6 Sync engine: per-source cursor, dedupe by `externalId`, batching, retry/backoff, 429 `Retry-After`, progress state, token lease refresh
- [x] 5.7 Integration Hub wired: Sync now, source toggles, disconnect, last sync/event counts
- [x] 5.8 Extracted rules appear in Knowledge Hub after a sync

### Phase 6 — Knowledge, MCP surface, polish
- [ ] 6.1 Traceability graph from real nodes + trace links; superseded styling; source chips link to evidence `url`
- [ ] 6.2 MCP config snippets for Claude Code / Cursor / Antigravity using the real server URL + key
- [ ] 6.3 Empty / loading / error states on every screen
- [ ] 6.4 Tests: normalizers, sync engine, API client, auth guard; one Playwright smoke path
- [ ] 6.5 Tauri wrapper (Windows first)

### Backend asks (Core team)
1. Auth endpoints: login, signup, refresh, logout (Core wraps Supabase); bearer-token check on every route; CORS for the app origin / Tauri.
2. Integrations: `GET …/integrations/{provider}/authorize`, OAuth `callback`, `GET /projects/{id}/integrations`, `PUT …/integrations/{provider}` with `{ account, sources: [{ id, name }] }` (replaces the monitored set; kept sources keep their cursor), `PATCH …/sources/{id}` `{ active }`, `DELETE …/integrations/{provider}`, `POST …/token-lease` (short-lived provider token). The frontend lists channels/repos itself with that token, so there is no `/sources` route.
3. `POST /projects/{id}/ingest` taking `IngestBatch`, idempotent on `(source, externalId)`, returns accepted/duplicate counts; forwards to RAG internally.
4. Document upload endpoint + status polling.
5. Read endpoints for projects list, rules + trace graph, audit.

### Risks to watch
- Slack/GitHub rate limits, incl. Slack's lower limits for non-Marketplace apps (verify current numbers before relying on bulk history reads).
- Short-lived provider tokens in the frontend are fine for a desktop app but still sit in memory — keep them out of logs and storage.
- Private-channel/repo permissions differ per scope; surface "missing scope" errors clearly.
- Real enterprise data isn't available (report §2.7) → keep recorded fixtures for tests and demos.
