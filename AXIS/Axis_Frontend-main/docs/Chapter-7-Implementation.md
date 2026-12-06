# Chapter 7 – Implementation

**Project:** A.X.I.S. – Architecture & Execution Intelligence Studio (FYP F26-078)
**Component covered:** The frontend application (desktop-style web client) and its development-time sign-in helper
**Repository folder:** `Fyp_Frontend`

---

## 7.1 Overview of the implemented component

The component implemented in this portion of the project is the **A.X.I.S. frontend**: the application a developer uses to describe a system's architecture, connect the team's Slack workspace and GitHub account, and manage access for coding agents. It is written as a single-page application in React and TypeScript.

The frontend has three responsibilities:

1. **Present the product screens** designed in Figma: sign-in, project dashboard, structural and developmental architecture canvases, knowledge hub, integrations hub, developer access and MCP, project settings and audit logs.
2. **Collect knowledge from Slack and GitHub** on a five-minute cycle, using the official JavaScript libraries, and convert everything into **one common data structure** before it is sent on.
3. **Talk only to the Core backend** (MCP and Supabase). The frontend never talks to Supabase directly, and the RAG/embedding backend sits behind Core and is never called from the browser.

```mermaid
flowchart LR
    subgraph Browser["A.X.I.S. frontend (this work)"]
        UI["Screens and canvases"]
        SYNC["Sync scheduler (every 5 min)"]
        CONN["Slack and GitHub connectors"]
        NORM["Unified evidence schema"]
        API["API layer (one contract)"]
    end
    Slack[(Slack API)]
    GitHub[(GitHub API)]
    HELPER["Sign-in helper (dev only)"]
    CORE["Core backend: MCP + Supabase"]
    RAG["RAG / embedding backend"]

    UI --> API
    SYNC --> CONN
    CONN -->|official SDKs| Slack
    CONN -->|official SDKs| GitHub
    CONN --> NORM --> API
    API -->|REST| CORE
    API -.->|OAuth sign-in, token lease| HELPER
    CORE --> RAG
```

*Figure 7.1 – Where the frontend sits in the A.X.I.S. system.*

The frontend is built against a **contract** (Section 7.5) with two interchangeable implementations: an in-browser mock used by default, and an HTTP implementation that is switched on by one environment variable. The sign-in helper in Section 7.9 provides the OAuth endpoints that the Core backend will offer.

---

## 7.2 Technologies and tools

| Area | Technology | Used for |
|---|---|---|
| UI framework | React 19, TypeScript 6 | Components and static typing across the whole code base |
| Build tool | Vite 8 | Dev server, production build, dev-time proxy for the Slack API |
| Styling | Tailwind CSS 4 | Styling that matches the Figma design |
| Routing | React Router 7 | Route tree, protected routes, project-scoped layouts |
| Server state | TanStack Query 5 | Caching, invalidation and loading/error states for data from the API |
| Client state | Zustand 5 | Unsaved canvas drafts, UI state (sync status, toasts), fetched-data log |
| Canvases | React Flow (`@xyflow/react` 12) | Node-and-edge editors for the two architecture views |
| Validation | Zod 4 | Runtime schema for the unified evidence structure |
| Slack integration | `@slack/web-api` 8 | Channel listing, message history, thread replies, user lookup |
| GitHub integration | `@octokit/rest` 22 | Repositories, pull requests, issues, reviews, comments |
| Icons | `lucide-react` | Interface icons |
| Testing | Vitest 5 | 51 automated tests (frontend connectors and sign-in helper) |
| Linting | oxlint | Static checks |
| Sign-in helper | Node.js (built-in `http` and `crypto`, no extra packages) | Slack and GitHub OAuth during development |

---

## 7.3 Structure of the code

The source is organised by responsibility so that screens stay free of networking details.

```
Fyp_Frontend/
├── src/
│   ├── pages/            One file per screen (Dashboard, Structural, Developmental,
│   │                     Knowledge, Integrations, Access, Settings, Audit, Auth)
│   ├── components/       Layouts (global + project), shared UI pieces, provider icons
│   ├── features/         Data hooks per area: projects, canvas, knowledge, integrations,
│   │                     access, audit, auth. Screens call these, never the API directly
│   ├── lib/
│   │   ├── api/          The API contract, mock adapter, HTTP adapter, session, sign-in helper client
│   │   ├── connectors/   Slack and GitHub connectors, normalizers, errors, transport
│   │   ├── unified/      The unified evidence schema (Zod)
│   │   ├── sync.ts       The sync engine
│   │   ├── useSyncScheduler.ts   The five-minute scheduler
│   │   ├── oauthPopup.ts The connect popup
│   │   ├── graph.ts      Cycle detection, topological order
│   │   └── constraints.ts  Rules generated from the structural canvas
│   ├── shims/            Browser stand-ins for Node modules the Slack SDK imports
│   └── types.ts          Shared domain types
├── dev-oauth/            Sign-in helper: server, encrypted token vault, provider code, tests
└── start-dev.bat         One-click launcher (tunnel + helper + app)
```

The application is roughly **7,300 lines** of TypeScript/TSX in `src`, plus about **650 lines** in the sign-in helper and its tests.

---

## 7.4 Application shell, routing and authentication

**Route tree.** `App.tsx` defines the routes. The public routes are `/login` and `/register`. Everything else sits behind a `RequireAuth` guard, split into two layouts:

- `GlobalLayout`: project dashboard (`/`) and audit logs (`/audit`).
- `ProjectLayout`: everything inside a project, under `/p/:pid/` with child routes `structural`, `developmental`, `knowledge`, `integrations`, `access` and `settings`. Opening a project redirects to `structural`.

**Session handling.** The signed-in user comes from a single query (`useMe`). The session (access and refresh tokens) is held in `session.ts`. The HTTP wrapper (`http.ts`) adds the bearer token to every request and handles three situations:

- **Expired access token:** on a `401` it performs **one** refresh at a time. Several requests failing together share the same refresh call (a single-flight promise), then each is retried once.
- **Session lost:** if the refresh fails, a `session-expired` event is raised. A watcher (`useSessionWatch`) clears cached data, shows a message and returns the user to the sign-in screen.
- **Several tabs:** a `storage` listener follows sign-in and sign-out performed in another tab.

On sign-in, sign-up and sign-out, all cached server data, unsaved canvas drafts and fetched Slack/GitHub text are cleared, so one user's data is never shown to the next.

Requests have a 15-second timeout. Login and sign-up treat `401`/`409` as "wrong credentials" / "account exists" rather than "session expired".

---

## 7.5 API layer: one contract, two adapters

All backend communication is described by one TypeScript interface, `AxisApi` (`src/lib/api/contract.ts`), grouped as `auth`, `projects`, `structural`, `dev`, `docs`, `rules`, `integrations`, `keys` and `audit`. Screens never import an adapter. They use hooks in `src/features`, which call `api` from `lib/api/index.ts`.

| Adapter | When it is used | Purpose |
|---|---|---|
| `mockApi` | Default (no `VITE_CORE_API_URL`) | Complete in-browser backend with seeded data saved in `localStorage`. It lets every screen, including save, validation and sync, work without a server |
| `httpApi` | When `VITE_CORE_API_URL` is set | REST client for the Core backend. Its paths (for example `PUT /projects/:id/structural`, `POST /projects/:id/integrations/:provider/ingest`) are the **proposed contract** to agree with the Core team |

Behaviour that depends on the server is mirrored in the mock so the UI is exercised realistically: a developmental save is rejected with `422` if the stages contain a cycle or an unnamed stage, an API key secret is returned only once at creation, and a structural save returns a new version number together with the rules generated from it.

This arrangement means that when the Core backend is ready, switching the frontend over requires only the environment variable and agreement on the paths, not changes to any screen.

---

## 7.6 Screens

Each screen follows the Figma design. Text and headings that did not serve a purpose were deliberately removed to keep the interface simple.

| Screen | Implementation |
|---|---|
| **Sign in / Create account** (`Auth.tsx`) | Form validation, error messages from the API, redirect back to the page the user was trying to open |
| **Dashboard** (`Dashboard.tsx`) | Project grid with search and sort, a "Create New Project" tile, and a confirmation dialog before deleting a project |
| **Structural Architecture** (`Structural.tsx`) | React Flow canvas of services, gateways, databases, auth and frontends; node inspector; "Rules from this canvas" panel; version history |
| **Developmental Architecture** (`Developmental.tsx`) | React Flow canvas of delivery stages with optional target and release fields; dependency validation; ordered "View" |
| **Knowledge Hub** (`Knowledge.tsx`) | Two views: uploaded documents (search, sort, type filter, upload, delete) and extracted rules/constraints (including superseded ones) |
| **Integrations Hub** (`Integrations.tsx`) | Slack and GitHub cards, the connect dialog, per-source switches, sync status and the fetched-data panels (Section 7.8.5) |
| **Developer Access & MCP** (`Access.tsx`) | MCP endpoint, ready-to-paste connection snippets for Claude Code, Cursor and Antigravity, API-key generation (secret shown once, copy button), revoke with confirmation |
| **Project Settings** (`Settings.tsx`) | Rename and describe a project; delete with confirmation |
| **Audit Logs** (`Audit.tsx`) | Searchable, filterable list of requests, projects and agent activity |

Shared behaviour: empty states with a clear next step, error states with a retry button, an offline banner, and toasts for results of actions.

---

## 7.7 Canvas editing

### 7.7.1 Drafts

Edits to either canvas are kept in a Zustand store (`features/canvas/drafts.ts`) per project, so work survives switching tabs and is discarded only on sign-out. A signature function compares the draft with the last saved version to show whether there are **unsaved changes**.

### 7.7.2 Structural canvas

`features/canvas/actions.ts` holds the operations: add a node from a preset (with a **unique name** generated automatically, because names must be unique on save), update, remove (which also removes its edges), and connect (ignoring self-links and duplicate links).

### 7.7.3 Developmental canvas

Stages are linked by dependencies. Two algorithms in `lib/graph.ts` keep the plan valid:

- **Cycle prevention** (`wouldCreateCycle`): before an edge is added, a depth-first search checks whether the target can already reach the source. A link that would create a loop is rejected at the moment the user draws it.
- **Ordering** (`topoOrder`): Kahn's algorithm produces the order in which stages must ship, dependencies first. This order drives the left-to-right layout and the ordered view.

### 7.7.4 Rules from the structural canvas

`lib/constraints.ts` converts the architecture into constraints, mirroring what the backend does on save:

- For every **database**, only the services connected to it may access it. If other services exist, a `high`-severity constraint is generated naming the permitted services.
- If a **gateway** exists, a `medium`-severity constraint states that public traffic must enter through it.

Rule identifiers are stable, so saving again **adds only what is new and supersedes what changed or disappeared** (`mergeCanvasConstraints`), instead of duplicating rules. After a save, the screen shows how many rules were added and superseded.

---

## 7.8 Knowledge collection from Slack and GitHub

This is the core of the frontend's data work: pull, convert to one structure, send to Core.

```mermaid
sequenceDiagram
    participant S as Scheduler (every 15 s check)
    participant E as Sync engine
    participant B as Sign-in helper / Core
    participant C as Connector (Slack / GitHub)
    participant P as Provider API
    participant K as Core ingest endpoint

    S->>E: integration is older than 5 min
    E->>B: lease token
    B-->>E: short-lived token
    E->>C: pull(source, cursor)
    C->>P: SDK calls (paginated)
    P-->>C: raw messages / PRs / issues
    C-->>E: unified items + new cursor
    E->>K: batches of up to 200 (validated, retried)
    K-->>E: accepted, duplicates, new rules
```

*Figure 7.2 – One synchronisation.*

### 7.8.1 The unified evidence structure

`lib/unified/schema.ts` defines, with Zod, the one shape every item takes before it leaves the frontend. It corresponds to the Integration, Source and Evidence tables of the report's database design (Tables 4.17–4.19).

- **`UnifiedSource`**: provider, external id (Slack channel id or GitHub repository id), kind, name, active flag, last synced time.
- **`UnifiedEvidence`**: provider, source id, **`externalId`** (idempotency key: `channel:ts` for Slack, the GitHub node id), **`evidenceType`** (`message`, `thread_reply`, `pull_request`, `pr_review`, `pr_comment`, `issue`, `issue_comment`), author, plain-text `content`, permalink `url`, `itemStatus` (`active`, `open`, `closed`, `merged`, `edited`, `deleted`), `parentExternalId` (thread, pull request or issue), timestamps, and a small `meta` object.
- **`IngestBatch`**: provider, source, items, the **resume cursor**, and fetch time. This is what is actually sent to Core.

Every batch is validated with this schema **before** it is sent, so malformed data cannot reach the backend. Embeddings are not created here; that is done behind Core.

### 7.8.2 Slack connector

`connectors/slack/connector.ts` uses `@slack/web-api` and implements three operations:

- **`identify`** (`auth.test`): returns the workspace address shown on the card.
- **`listSources`** (`conversations.list`, paginated): public and private channels, archived ones excluded, sorted by name. This feeds the channel picker.
- **`pull`**: reads `conversations.history` page by page, then **thread replies** for threads that received replies since the last cursor, then looks up each author and each @-mentioned person once (`users.info`). It then converts everything to unified items, oldest first.

Design decisions:

- **Cursor** = timestamp of the newest message already sent. The next pull starts from the cursor but looks back **three days**, because replies can appear on old threads.
- **First pull** backfills the last **30 days**.
- **Limits** protect the browser and the Slack rate limit: at most 25 history pages and 50 threads per pull.
- The SDK's automatic retries are enabled (3 retries, exponential delay), and the SDK is given the app's own `fetch` so that tests and the dev proxy can intercept it.
- Slack's API does not allow browser calls (no CORS), so in development the Vite server proxies `/slack-api` to Slack. The call is made through the connector's replaceable `fetch`, so it can be routed through a proxy by setting `VITE_SLACK_API_URL`.

`slack/normalize.ts` turns a message into evidence. It:

- skips housekeeping (joins, leaves, topic changes, deleted messages) and empty messages;
- **cleans Slack mrkdwn into plain text**: `<@U123>` becomes `@name`, channel links keep their label, links keep text and address, HTML entities are decoded, bold/italic/strike/code marks are removed;
- marks replies (`thread_reply` with a parent id), edited messages, and builds a **permalink** back to the original message.

### 7.8.3 GitHub connector

`connectors/github/connector.ts` uses `@octokit/rest`:

- **`identify`**: the signed-in account (`github.com/<login>`).
- **`listSources`**: all repositories the user can access (owned, collaborator, organisation member), paginated, most recently updated first.
- **`pull`**: collects, for the chosen repository, **pull requests**, **issues** (pull requests are filtered out of the issue list), **issue comments**, **inline review comments**, and **reviews with their text**, then normalises and sorts them by creation time.

Design decisions:

- **Cursor** = the time the pull *started* (not when it finished), so anything that changes during the pull is picked up next time.
- Pull requests are listed newest-updated first and paging stops as soon as already-seen items are reached.
- Reviews need one request per pull request, so at most 30 pull requests are opened per pull.
- **Rate limits:** a limit that clears within 30 seconds is waited out once automatically (a request hook reads `retry-after` / `x-ratelimit-reset`). A longer wait is reported to the user instead of blocking the app.

### 7.8.4 Sync engine and scheduler

`lib/sync.ts` runs one synchronisation for one integration:

1. Read the integration and its **active** sources.
2. **Lease a token** from the helper/Core (the token is kept in memory only, never stored in the frontend).
3. For each source: pull, then split into **batches of at most 200 items**, validate each with Zod, and send. The cursor travels with the last batch of a source.
4. Sending is retried up to three times with growing delays, **only** for network errors and `5xx` responses. A `4xx` is not retried because the request itself is wrong.
5. A failing source **does not stop the others**. Failures are collected and reported together ("2 sources failed – …"). If the provider rejects the token, the integration is **blocked** and the user is asked to reconnect, rather than retrying forever.
6. At the end the screen's data (integrations, rules, audit) is refreshed.

Because Core de-duplicates on (source, `externalId`), re-sending an item is harmless, which is what makes the look-back window and retries safe.

`lib/useSyncScheduler.ts` decides when to run. Every 15 seconds it checks every connected integration in every project; one whose **last sync time is older than five minutes** (`SYNC_INTERVAL_MS`) is synchronised. It compares against the stored last-sync time rather than a timer started at page load, so it behaves correctly after a reload and **catches up after the computer sleeps**. After a failure a source waits one minute (`SYNC_RETRY_MS`) before another attempt, and two runs of the same source can never overlap.

### 7.8.5 Viewing what was fetched

To make the collected data visible, the Integrations screen has two side-by-side panels, **Slack data** and **GitHub data** (`FetchedPanels.tsx`). Each shows counts by type and source, the time of the last fetch, and the items as cards (type, status, author, link to the original, content), each expandable to its **full unified JSON structure**. The log is capped at 300 items per project and provider, is kept only in `sessionStorage` (it contains message text) and is cleared on sign-out.

---

## 7.9 Connecting accounts: OAuth popup and sign-in helper

**Goal.** A user clicks *Connect*, signs in on Slack's or GitHub's own page, picks channels or repositories, and is done. Nobody pastes keys, secrets or tokens, and each user connects **their own** workspace or account.

**Difficulty.** Exchanging the one-time code for an access token needs the app's *client secret*. A secret must not be placed in a browser or desktop app. Therefore a small trusted server must do the exchange. In the final system that is the Core backend. During development it is the **sign-in helper** in `dev-oauth/`, which implements the same endpoints Core will:

| Endpoint | Purpose |
|---|---|
| `GET /projects/:pid/integrations/:provider/authorize` | Returns the provider's sign-in address with a one-time `state` |
| `GET /oauth/callback/:provider` | Where the provider returns the user; exchanges the code; shows a result page |
| `GET …/status?state=` | Tells the app whether **this** sign-in attempt completed |
| `POST …/token-lease` | Gives the frontend a short-lived token to run the connectors |
| `DELETE …` | Revokes the token at the provider and deletes it |
| `GET /health` | Shows whether Slack and GitHub are configured |

### 7.9.1 Connect flow in the frontend

`oauthPopup.ts` and the connect dialog in `Integrations.tsx`:

1. The popup is opened **synchronously inside the click** (blank page), so browser pop-up blockers allow it; the real address is set when the helper answers.
2. The user signs in and consents on the provider's page; the provider redirects to the helper's callback page, which reports the result to the app with `postMessage`.
3. Only messages from **trusted origins** are accepted: the app's own origin, the configured backend origins, and the origin taken from the `redirect_uri` of the sign-in address. A `BroadcastChannel` is a same-origin fallback where a popup loses its opener.
4. If the user closes the popup, the app asks the helper whether **that attempt** completed (via `state`) instead of assuming. This fixed a defect found during testing, where cancelling a new sign-in wrongly reused an older stored token and showed the previous workspace's channels.
5. After sign-in the dialog lists the account's channels or repositories (from the connector's `listSources`); the user chooses which to monitor. Choices can be edited later without reconnecting.

### 7.9.2 Security measures in the helper

- Client secrets live only in `dev-oauth/.env` (git-ignored) and in the helper process; the frontend never receives them.
- **Tokens are encrypted at rest** (`vault.mjs`) with **AES-256-GCM**. Each entry is bound to its own slot (`user|project|provider`) as authenticated data, so a ciphertext copied into another slot will not decrypt. Writes are atomic (temp file then rename).
- Each sign-in uses a random **one-time `state`** that expires after 10 minutes and is deleted on first use, whatever the outcome. Unknown or reused states are rejected before any call to the provider.
- The helper listens on **127.0.0.1 only**; only the exact app origins configured may call it, enforced on every request and by CORS.
- The result page uses a strict **Content-Security-Policy with a per-response nonce**, escapes all text, and reports back to the **exact** origin that started the sign-in (never `*`).
- Logs never contain authorisation codes or tokens (query strings are never logged).
- Disconnecting **revokes** the token at Slack/GitHub as well as deleting it.

### 7.9.3 Design notes on the helper

The helper identifies the user by a request header, which is appropriate on a loopback address. Tokens are handed to the frontend for each sync (a short lease, never stored) because the connectors run in the browser. GitHub OAuth Apps grant access by scope (`repo`, or `public_repo` for public repositories only), so the user's choice of repositories is made in the repository picker.

### 7.9.4 Developer launcher

Slack requires an `https` redirect address, so a public tunnel is needed. `start-dev.bat` (with `scripts/start-dev.ps1`) checks the tools, starts a Cloudflare tunnel, prints the three values to update by hand (`PUBLIC_URL` in the helper's `.env`, the Slack redirect URL, the GitHub callback URL), waits, then starts the helper and the app, and shuts all of them down on request. The launcher requests the tunnel itself with a longer timeout, because the standard command gave up too early on the development network.

---

## 7.10 Error handling and resilience

| Situation | Behaviour |
|---|---|
| Backend unreachable / timeout | Request aborts after 15 s; the screen shows an error state with a retry; the scheduler tries again on its next check |
| Access token expired | Single-flight refresh, request retried once; otherwise return to sign-in with a message |
| Slack/GitHub rejects the token | Plain message ("Connect Slack again"), integration blocked from auto-retry until reconnected |
| Missing permission, channel not found, not a channel member | Specific, actionable message naming the channel or repository |
| Rate limit | Short limits waited out; longer ones reported and retried later |
| One source fails | Other sources still sync; failures shown together |
| Transient send failure to Core | Up to 3 attempts with growing delay (network and `5xx` only) |
| Popup blocked / cancelled / timed out (5 min) | Distinct messages, no partial connection |
| Malformed data | Rejected by schema validation before sending |
| Offline | A banner tells the user; calls fail with a clear message and are retried by the scheduler |

Provider errors are translated in one place per connector (`friendly()`), so no raw SDK error text reaches the user.

---

## 7.11 Testing and verification

**Automated tests (Vitest): 51 tests in 5 files, all passing.**

| File | Tests | What is covered |
|---|---|---|
| `slack/normalize.test.ts` | 10 | mentions, channels and groups to readable text; link labels; entities and formatting marks; code blocks; top-level messages and thread replies mapped to valid evidence; edits; skipped housekeeping; bot authors |
| `slack/connector.test.ts` | 9 | workspace identity; paginated channel list; first pull (all pages and threads, names resolved, cursor); later pull with the 3-day look-back; unchanged cursor when nothing is new; rate-limit wait; rejected token; missing permission; channel the app is not in |
| `github/normalize.test.ts` | 8 | pull requests and issues mapped to valid evidence; open / closed / merged; empty descriptions; comments linked to their parent; edited comments; bots and empty comments skipped; reviews with text kept, bare approvals skipped |
| `github/connector.test.ts` | 8 | account identity; paginated repositories; pull of PRs, issues, reviews and comments since the cursor; 30-day first pull; short rate limit waited out; long rate limit reported; rejected token; repository that cannot be seen |
| `dev-oauth/broker.test.mjs` | 16 | origin and user-header checks; Slack and GitHub sign-in end to end; one-time and expiring `state`; denied sign-in; no leaking of provider errors; strict result-page policy; token lease limited to the connecting user and project; revoke on disconnect; encryption (copied, tampered or wrong-key entries refused); refusal to start without a key |

The connector tests run against a fake HTTP server (`src/test/fakeServer.ts`), so they exercise the real SDKs without internet access.

**Static checks:** `tsc -b` (strict TypeScript) and `oxlint` both pass with no errors.

**Manual and end-to-end checks:**

- All screens exercised in the browser on the mock adapter, including the connect dialog and the fetched-data panels.
- **A real Slack workspace was connected through the helper and the tunnel:** sign-in popup, channel list, channel selection and message pull worked. A second, separate workspace was connected to confirm that **each user binds their own workspace** rather than the developer's.
- **A real GitHub account was connected through a GitHub OAuth App:** sign-in popup, repository picker and pull worked, and the pulled data appears in the GitHub data panel in the unified structure.
- The cancelled-popup defect described in 7.9.1 was reproduced and fixed, and a regression test was added.

---

## 7.12 Summary of completed work

| Area | What was delivered |
|---|---|
| Interface | All screens built to the Figma design: sign-in and sign-up, project dashboard, structural and developmental canvases, knowledge hub, integrations hub, developer access and MCP, project settings, audit logs |
| API layer | One typed contract with a complete in-browser mock and an HTTP implementation, session refresh, timeouts and expiry handling |
| Canvases | Draft editing, cycle prevention, dependency ordering, rule generation with add/supersede on save, version history |
| Unified data | One validated evidence structure shared by Slack and GitHub |
| Slack | Connector (channels, history, thread replies, names, mrkdwn cleaning), channel picker, verified with real workspaces |
| GitHub | Connector (pull requests, issues, reviews, comments), repository picker, verified with a real account through a GitHub OAuth App |
| Synchronisation | Sync engine with batching, retry, per-source failure handling and re-authorisation handling; scheduler every 5 minutes with catch-up after sleep |
| Sign-in | OAuth popup flow where users only sign in with the provider; helper with encrypted token vault, one-time `state`, exact-origin checks, revoke on disconnect |
| Visibility | Slack data and GitHub data panels showing every fetched item in the unified structure |
| Developer access | API-key generation and revocation, MCP connection snippets for Claude Code, Cursor and Antigravity |
| Tooling | 51 automated tests, strict type checking, linting, one-click launcher |
