import crypto from 'node:crypto'
import http from 'node:http'
import { pathToFileURL } from 'node:url'
import { isConfigured, loadConfig } from './config.mjs'
import { providers, ProviderError } from './providers.mjs'
import { createVault } from './vault.mjs'

/*
 * The A.X.I.S. sign-in helper ("auth broker"). It does the one thing a browser or desktop app cannot do safely:
 * hold the Slack / GitHub client secrets and trade the one-time code for an access token. The user only ever sees
 * the provider's own sign-in page. This is the same contract the Core backend will implement:
 *
 *   GET    /projects/:pid/integrations/:provider/authorize    → { url }      address to open in the popup
 *   GET    /oauth/callback/:provider                          → HTML         where the provider sends the user back
 *   GET    /projects/:pid/integrations/:provider/status?state= → { authorized, completed }  (completed = THIS attempt finished)
 *   POST   /projects/:pid/integrations/:provider/token-lease  → { token, expiresAt, account }
 *   DELETE /projects/:pid/integrations/:provider              → 204         revoke + forget
 */

const SAFE_ID = /^[\w.@-]{1,200}$/
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const forScript = (value) => JSON.stringify(value).replace(/</g, '\\u003c')

export function createBroker(config) {
  const vault = createVault(config.vaultPath, config.tokenKey)
  /** one-time sign-in attempts: state → who started it and where to report back */
  const attempts = new Map()
  /** sign-ins that finished successfully, so the app can tell "this attempt worked" from "an old token exists" */
  const completed = new Map()
  const redirectUri = (provider) => new URL(`/oauth/callback/${provider}`, config.publicUrl).href
  const slot = (userId, pid, provider) => `${userId}|${pid}|${provider}`

  const purge = () => {
    const now = Date.now()
    for (const [state, a] of attempts) if (a.expires < now) attempts.delete(state)
    for (const [state, a] of completed) if (a.expires < now) completed.delete(state)
  }

  function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(body === undefined ? '' : JSON.stringify(body))
  }

  /** The small page the provider lands the popup on; it tells the app how it went, then closes itself. */
  function resultPage(res, { ok, provider, message, targetOrigin }) {
    const nonce = crypto.randomBytes(16).toString('base64')
    const msg = { type: 'axis:oauth', provider, ok, ...(ok ? {} : { error: message }) }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'`,
    })
    res.end(`<!doctype html><meta charset="utf-8"><title>A.X.I.S.</title>
<style nonce="${nonce}">body{margin:0;display:grid;place-items:center;min-height:100vh;background:#0a0f0d;color:#dfe4e0;font:14px system-ui,sans-serif}p{max-width:320px;text-align:center;line-height:1.5}</style>
<p>${escapeHtml(ok ? 'Connected. You can close this window.' : message)}</p>
<script nonce="${nonce}">
  var target = ${forScript(targetOrigin ?? null)};
  if (target && window.opener) window.opener.postMessage(${forScript(msg)}, target);
  if (${ok ? 'true' : 'false'}) setTimeout(function () { window.close(); }, 300);
</script>`)
  }

  async function callback(url, res, provider) {
    purge()
    const state = url.searchParams.get('state') ?? ''
    const attempt = attempts.get(state)
    attempts.delete(state) // one use only, whatever happens next
    if (!attempt || attempt.provider !== provider) {
      return resultPage(res, { ok: false, provider, message: 'This sign-in link has expired. Close this window and try connecting again.' })
    }
    const report = (ok, message) => resultPage(res, { ok, provider, message, targetOrigin: attempt.origin })

    if (url.searchParams.get('error')) return report(false, 'Authorization was denied.')
    const code = url.searchParams.get('code')
    if (!code) return report(false, 'The provider did not return an authorization code.')

    try {
      const got = await providers[provider].exchange(config.providers[provider], { code, redirectUri: redirectUri(provider) })
      vault.put(slot(attempt.userId, attempt.pid, provider), { ...got, createdAt: new Date().toISOString() })
      completed.set(state, { userId: attempt.userId, pid: attempt.pid, provider, expires: Date.now() + config.stateTtlMs })
      return report(true)
    } catch (e) {
      console.error(`[broker] ${provider} code exchange failed: ${e instanceof ProviderError ? e.code : 'network_error'}`)
      return report(false, 'The connection could not be completed. Please try again.')
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', config.publicUrl)
    const origin = req.headers.origin
    const allowedOrigin = origin && config.appOrigins.includes(origin) ? origin : null
    if (allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin)
      res.setHeader('Access-Control-Allow-Headers', 'X-Axis-User, Content-Type')
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
      res.setHeader('Vary', 'Origin')
    }
    if (req.method === 'OPTIONS') return allowedOrigin ? send(res, 204) : send(res, 403, { detail: 'Origin not allowed.' })

    if (url.pathname === '/health') return send(res, 200, { ok: true, configured: { slack: isConfigured(config.providers.slack), github: isConfigured(config.providers.github) } })

    // the provider sends the user's browser here; it carries no Origin and is protected by `state`
    const cb = url.pathname.match(/^\/oauth\/callback\/(slack|github)$/)
    if (cb && req.method === 'GET') return callback(url, res, cb[1])

    const m = url.pathname.match(/^\/projects\/([^/]+)\/integrations\/(slack|github)(?:\/(authorize|status|token-lease))?$/)
    if (!m) return send(res, 404, { detail: 'Not found.' })

    // everything below acts for one signed-in user; only the A.X.I.S. frontend may call it
    const userId = req.headers['x-axis-user']
    if (!allowedOrigin || typeof userId !== 'string' || !SAFE_ID.test(userId)) return send(res, 403, { detail: 'Not allowed.' })
    const [, pid, provider, action] = m
    if (!SAFE_ID.test(pid)) return send(res, 400, { detail: 'Bad project id.' })
    const id = slot(userId, pid, provider)

    if (action === 'authorize' && req.method === 'GET') {
      const p = config.providers[provider]
      if (!isConfigured(p)) return send(res, 501, { detail: `${provider === 'slack' ? 'Slack' : 'GitHub'} is not set up on the sign-in helper yet. Add its client ID and secret to dev-oauth/.env.` })
      purge()
      const state = crypto.randomBytes(24).toString('base64url')
      attempts.set(state, { userId, pid, provider, origin: allowedOrigin, expires: Date.now() + config.stateTtlMs })
      return send(res, 200, { url: providers[provider].authorizeUrl(p, { redirectUri: redirectUri(provider), state }) })
    }

    if (action === 'status' && req.method === 'GET') {
      purge()
      const done = completed.get(url.searchParams.get('state') ?? '')
      const thisAttempt = !!done && done.userId === userId && done.pid === pid && done.provider === provider
      return send(res, 200, { authorized: vault.get(id) !== null, completed: thisAttempt })
    }

    if (action === 'token-lease' && req.method === 'POST') {
      const entry = vault.get(id)
      if (!entry) return send(res, 404, { detail: 'Not connected.' })
      return send(res, 200, { token: entry.token, account: entry.account, expiresAt: new Date(Date.now() + config.leaseMs).toISOString() })
    }

    if (!action && req.method === 'DELETE') {
      const entry = vault.get(id)
      if (entry) {
        await providers[provider].revoke(config.providers[provider], { token: entry.token }).catch(() => undefined) // best effort
        vault.delete(id)
      }
      return send(res, 204)
    }

    return send(res, 405, { detail: 'Method not allowed.' })
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error(`[broker] ${req.method} ${(req.url ?? '').split('?')[0]} failed: ${e?.name ?? 'Error'}`) // never the query: it holds codes
      if (!res.headersSent) send(res, 500, { detail: 'Internal error.' })
      else res.end()
    })
  })
}

// run directly: `npm run broker`
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const config = loadConfig()
  const server = createBroker(config)
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${config.port} is already in use — is the sign-in helper already running?` : `Could not start: ${e.message}`)
    process.exit(1)
  })
  server.listen(config.port, config.host, () => {
    const ready = Object.entries(config.providers).map(([name, p]) => `${name}: ${isConfigured(p) ? 'ready' : 'NOT configured'}`)
    console.log(`A.X.I.S. sign-in helper on ${config.publicUrl.origin}  (${ready.join(', ')})`)
    console.log(`Allowed app origins: ${config.appOrigins.join(', ')}`)
  })
}
