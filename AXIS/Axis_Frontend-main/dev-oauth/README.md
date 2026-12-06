# Sign-in helper (auth broker)

> **Setting it up? Start with [SETUP.md](SETUP.md)** — a checklist of which credential goes where.

Lets people connect Slack and GitHub by clicking **Connect** and signing in on the provider's own page. Nobody pastes keys or tokens.

It exists because turning the provider's one-time code into an access token needs the app's **client secret**, which must never ship in a browser or desktop app. This small server holds it. It implements the same calls the Core backend will, so when Core exists this folder is deleted and nothing in the frontend changes.

## One-time setup (developer)
1. Register a Slack app and a GitHub OAuth App (steps below) and note each **Client ID** and **Client Secret**.
2. `npm run broker:init` — creates `dev-oauth/.env` with a fresh encryption key.
3. Put the four client values into `dev-oauth/.env`.
4. `npm run broker` (leave it running) and set `VITE_AUTH_BROKER_URL=http://localhost:8787` for the frontend (`.env.local`).

### Slack
- api.slack.com/apps → your app → **Basic Information → App Credentials**: Client ID + Client Secret.
- **OAuth & Permissions → Redirect URLs**: add `<PUBLIC_URL>/oauth/callback/slack`. Slack generally requires `https`, so run a tunnel and set `PUBLIC_URL` to it.
- **User Token Scopes**: `channels:read`, `groups:read`, `channels:history`, `groups:history`, `users:read`.

### GitHub
cloudflared tunnel --url http://localhost:8787
- Settings → Developer settings → **OAuth Apps → New OAuth App**. Callback URL: `<PUBLIC_URL>/oauth/callback/github` (`http://localhost:8787/...` is accepted).
- Copy the Client ID and **Generate a new client secret**.
- Default scope is `repo`; set `GITHUB_SCOPES=public_repo` for public repositories only.

## Everyday start
Double-click `start-dev.bat` in the project root. It starts the tunnel, prints the address to put in `dev-oauth/.env`, Slack and GitHub (the tunnel address changes every run), waits while you update them, then starts the helper and the app. Press Enter in its window to stop everything.

## What keeps it safe
- Secrets exist only in `dev-oauth/.env` (git-ignored) and this process. The frontend never receives them.
- Tokens are stored encrypted (AES-256-GCM, each bound to its own slot) in `dev-oauth/data/` (git-ignored).
- Listens on `127.0.0.1` only. Only the origins in `APP_ORIGINS` may call it (checked on every request, and enforced by CORS).
- Each sign-in uses a random one-time `state` that expires in 10 minutes; a reused or unknown `state` is rejected before any provider call.
- The result page reports back to the exact origin that started the sign-in (never `*`), uses a strict CSP, and the logs never contain codes or tokens.
- Disconnecting revokes the token at the provider and deletes it here.

## Limits (development tool)
- It identifies the user by a header the frontend sends. That is fine on loopback; Core must authenticate with its real session instead.
- Tokens are handed to the frontend for each sync because the connectors run there; Core can instead pull server-side.
- GitHub OAuth Apps grant all-or-nothing by scope; per-repository consent needs a GitHub App (not implemented here).
- No token refresh: Slack tokens do not expire unless token rotation is on; GitHub OAuth App tokens do not expire.
