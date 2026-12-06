import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from './config.mjs'
import { createBroker } from './server.mjs'
import { createVault } from './vault.mjs'

const APP = 'http://localhost:5173'
const SECRET = 'slack-client-secret-VALUE'
const GH_SECRET = 'github-client-secret-VALUE'
const TOKEN = 'xoxp-the-users-real-token-123'

/** stands in for Slack's and GitHub's token / revoke endpoints and records what it was sent */
async function fakeProviders() {
  const seen = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString()
      const body = (req.headers['content-type'] ?? '').includes('json') ? (raw ? JSON.parse(raw) : {}) : Object.fromEntries(new URLSearchParams(raw))
      seen.push({ method: req.method, path: req.url, body, auth: req.headers.authorization })
      const reply = (o) => (res.writeHead(200, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(o)))
      if (req.url === '/slack/token')
        return body.client_secret === SECRET && body.code === 'good-code'
          ? reply({ ok: true, authed_user: { access_token: TOKEN, scope: 'channels:read' }, team: { name: 'Acme' } })
          : reply({ ok: false, error: 'invalid_code' })
      if (req.url === '/github/token')
        return body.client_secret === GH_SECRET && body.code === 'good-code' ? reply({ access_token: 'gho_github_token', scope: 'repo' }) : reply({ error: 'bad_verification_code' })
      return reply({ ok: true })
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { seen, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) }
}

let providers, broker, base, vaultFile, config

async function start(extra = {}) {
  vaultFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'axis-vault-')), 'vault.json')
  providers = await fakeProviders()
  config = loadConfig({
    TOKEN_KEY: crypto.randomBytes(32).toString('base64'),
    PUBLIC_URL: 'http://localhost:8787',
    APP_ORIGINS: `${APP},http://localhost:5174`,
    VAULT_PATH: vaultFile,
    SLACK_CLIENT_ID: 'slack-id',
    SLACK_CLIENT_SECRET: SECRET,
    SLACK_TOKEN_URL: `${providers.base}/slack/token`,
    SLACK_REVOKE_URL: `${providers.base}/slack/revoke`,
    GITHUB_CLIENT_ID: 'gh-id',
    GITHUB_CLIENT_SECRET: GH_SECRET,
    GITHUB_TOKEN_URL: `${providers.base}/github/token`,
    GITHUB_API_URL: `${providers.base}/github/api`,
    ...extra,
  })
  broker = createBroker(config)
  await new Promise((r) => broker.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${broker.address().port}`
}

afterEach(async () => {
  await new Promise((r) => broker?.close(r))
  await providers?.close()
})

/** a request the way the frontend makes it */
const api = (p, { method = 'GET', origin = APP, user = 'ash@acme.ai' } = {}) =>
  fetch(base + p, { method, headers: { ...(origin ? { Origin: origin } : {}), ...(user ? { 'X-Axis-User': user } : {}) } })

const authorize = async (provider = 'slack', pid = 'p1', opts) => (await (await api(`/projects/${pid}/integrations/${provider}/authorize`, opts)).json()).url
const stateOf = (url) => new URL(url).searchParams.get('state')
const callback = (provider, params) => fetch(`${base}/oauth/callback/${provider}?${new URLSearchParams(params)}`)

describe('who may call the helper', () => {
  beforeEach(() => start())

  it('refuses other origins, missing user headers, and answers preflight only for the app', async () => {
    expect((await api('/projects/p1/integrations/slack/authorize', { origin: 'http://evil.example' })).status).toBe(403)
    expect((await api('/projects/p1/integrations/slack/authorize', { origin: null })).status).toBe(403)
    expect((await api('/projects/p1/integrations/slack/authorize', { user: null })).status).toBe(403)
    expect((await api('/projects/p1/integrations/slack/authorize', { user: 'a b; drop' })).status).toBe(403)

    const bad = await fetch(base + '/projects/p1/integrations/slack/authorize', { method: 'OPTIONS', headers: { Origin: 'http://evil.example' } })
    expect(bad.status).toBe(403)
    expect(bad.headers.get('access-control-allow-origin')).toBeNull()

    const good = await fetch(base + '/projects/p1/integrations/slack/authorize', { method: 'OPTIONS', headers: { Origin: APP } })
    expect(good.status).toBe(204)
    expect(good.headers.get('access-control-allow-origin')).toBe(APP) // exact origin, never *
  })
})

describe('signing in', () => {
  beforeEach(() => start())

  it('builds the provider address with a fresh state and never reveals the secret', async () => {
    const url = new URL(await authorize('slack'))
    expect(url.searchParams.get('client_id')).toBe('slack-id')
    expect(url.searchParams.get('user_scope')).toContain('channels:history')
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:8787/oauth/callback/slack')
    expect(url.searchParams.get('state').length).toBeGreaterThan(20)
    expect(url.href).not.toContain(SECRET)
    expect(stateOf(url.href)).not.toBe(stateOf(await authorize('slack')))
  })

  it('says so plainly when a provider has no credentials', async () => {
    await new Promise((r) => broker.close(r))
    await providers.close()
    await start({ GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '' })
    const res = await api('/projects/p1/integrations/github/authorize')
    expect(res.status).toBe(501)
    expect((await res.json()).detail).toContain('dev-oauth/.env')
  })

  it('completes a Slack sign-in: exchanges the code with the secret, stores the token encrypted, reports to the exact origin', async () => {
    const state = stateOf(await authorize('slack'))
    const page = await (await callback('slack', { code: 'good-code', state })).text()

    expect(page).toContain('Connected')
    expect(page).toContain(`"ok":true`)
    expect(page).toContain(`var target = "${APP}"`) // not "*"
    expect(providers.seen.find((s) => s.path === '/slack/token').body).toMatchObject({ client_id: 'slack-id', client_secret: SECRET, code: 'good-code' })

    expect(await (await api('/projects/p1/integrations/slack/status')).json()).toMatchObject({ authorized: true })
    const lease = await (await api('/projects/p1/integrations/slack/token-lease', { method: 'POST' })).json()
    expect(lease).toMatchObject({ token: TOKEN, account: 'Acme' })
    expect(new Date(lease.expiresAt).getTime()).toBeGreaterThan(Date.now())

    // nothing readable on disk
    const onDisk = fs.readFileSync(vaultFile, 'utf8')
    expect(onDisk).not.toContain(TOKEN)
    expect(onDisk).not.toContain('Acme')
  })

  it('completes a GitHub sign-in', async () => {
    const state = stateOf(await authorize('github'))
    expect(new URL(await authorize('github')).searchParams.get('scope')).toBe('repo')
    expect(await (await callback('github', { code: 'good-code', state })).text()).toContain('"ok":true')
    const lease = await (await api('/projects/p1/integrations/github/token-lease', { method: 'POST' })).json()
    expect(lease.token).toBe('gho_github_token')
  })

  it('tells a finished sign-in apart from an old stored token', async () => {
    const status = async (state, user) => (await (await api(`/projects/p1/integrations/slack/status?state=${encodeURIComponent(state)}`, user ? { user } : {})).json())

    // first connection completes
    const first = stateOf(await authorize('slack'))
    expect(await status(first)).toEqual({ authorized: false, completed: false }) // started, not finished
    await callback('slack', { code: 'good-code', state: first })
    expect(await status(first)).toEqual({ authorized: true, completed: true })
    expect(await status(first, 'someone@else.io')).toMatchObject({ completed: false }) // not someone else's

    // a second attempt that is abandoned: the old token still exists, but THIS attempt did not complete
    const second = stateOf(await authorize('slack'))
    expect(await status(second)).toEqual({ authorized: true, completed: false })
    expect(await status('made-up')).toMatchObject({ completed: false })
    expect(await (await api('/projects/p1/integrations/slack/status')).json()).toMatchObject({ completed: false })
  })

  it('uses each state once: a replay is refused before any provider call', async () => {
    const state = stateOf(await authorize('slack'))
    await callback('slack', { code: 'good-code', state })
    const calls = providers.seen.length
    const again = await (await callback('slack', { code: 'good-code', state })).text()
    expect(again).toContain('"ok":false')
    expect(again).toContain('expired')
    expect(providers.seen.length).toBe(calls)
  })

  it('rejects an unknown state, and one used for the other provider', async () => {
    const unknown = await (await callback('slack', { code: 'good-code', state: 'made-up' })).text()
    expect(unknown).toContain('"ok":false')
    expect(unknown).not.toContain('var target = "http') // no origin known, so nothing is posted anywhere
    expect(providers.seen).toHaveLength(0)

    const slackState = stateOf(await authorize('slack'))
    expect(await (await callback('github', { code: 'good-code', state: slackState })).text()).toContain('"ok":false')
    expect(providers.seen).toHaveLength(0)
  })

  it('expires old attempts', async () => {
    await new Promise((r) => broker.close(r))
    await providers.close()
    await start()
    config.stateTtlMs = 1
    const state = stateOf(await authorize('slack'))
    await new Promise((r) => setTimeout(r, 20))
    expect(await (await callback('slack', { code: 'good-code', state })).text()).toContain('expired')
    expect(providers.seen).toHaveLength(0)
  })

  it('reports a denied sign-in', async () => {
    const state = stateOf(await authorize('slack'))
    const page = await (await callback('slack', { error: 'access_denied', state })).text()
    expect(page).toContain('"ok":false')
    expect(page).toContain('denied')
    expect(providers.seen).toHaveLength(0)
    expect(await (await api('/projects/p1/integrations/slack/status')).json()).toMatchObject({ authorized: false })
  })

  it('does not leak provider error details and stores nothing when the exchange fails', async () => {
    const state = stateOf(await authorize('slack'))
    const page = await (await callback('slack', { code: 'wrong-code', state })).text()
    expect(page).toContain('"ok":false')
    expect(page).not.toContain('invalid_code')
    expect(page).not.toContain(SECRET)
    expect(await (await api('/projects/p1/integrations/slack/status')).json()).toMatchObject({ authorized: false })
  })

  it('serves the result page with a strict policy that allows only its own script', async () => {
    const state = stateOf(await authorize('slack'))
    const res = await callback('slack', { code: '', state })
    const csp = res.headers.get('content-security-policy')
    const nonce = /nonce-([^']+)/.exec(csp)[1]
    expect(csp).toContain("default-src 'none'")
    expect(await res.text()).toContain(`<script nonce="${nonce}">`)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  })
})

describe('using and ending a connection', () => {
  beforeEach(async () => {
    await start()
    await callback('slack', { code: 'good-code', state: stateOf(await authorize('slack')) })
  })

  it('hands tokens only to the user and project that connected', async () => {
    const lease = (p, user) => api(p, { method: 'POST', user }).then((r) => r.status)
    expect(await lease('/projects/p1/integrations/slack/token-lease', 'ash@acme.ai')).toBe(200)
    expect(await lease('/projects/p1/integrations/slack/token-lease', 'someone@else.io')).toBe(404)
    expect(await lease('/projects/other/integrations/slack/token-lease', 'ash@acme.ai')).toBe(404)
    expect(await lease('/projects/p1/integrations/github/token-lease', 'ash@acme.ai')).toBe(404)
  })

  it('revokes at the provider and forgets the token on disconnect', async () => {
    expect((await api('/projects/p1/integrations/slack', { method: 'DELETE' })).status).toBe(204)
    const revoke = providers.seen.find((s) => s.path === '/slack/revoke')
    expect(revoke.auth).toBe(`Bearer ${TOKEN}`)
    expect(await (await api('/projects/p1/integrations/slack/status')).json()).toMatchObject({ authorized: false })
    expect((await api('/projects/p1/integrations/slack/token-lease', { method: 'POST' })).status).toBe(404)
  })
})

describe('vault', () => {
  it('will not decrypt a copied entry, a tampered file, or with another key', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axis-vault-'))
    const file = path.join(dir, 'v.json')
    const key = crypto.randomBytes(32)
    const vault = createVault(file, key)
    vault.put('user|p1|slack', { token: 'secret' })
    expect(vault.get('user|p1|slack')).toEqual({ token: 'secret' })

    // the same ciphertext under a different slot name
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
    fs.writeFileSync(file, JSON.stringify({ ...stored, 'user|p2|slack': stored['user|p1|slack'] }))
    expect(createVault(file, key).get('user|p2|slack')).toBeNull()

    // another key
    expect(createVault(file, crypto.randomBytes(32)).get('user|p1|slack')).toBeNull()

    // flipped byte
    const tampered = JSON.parse(fs.readFileSync(file, 'utf8'))
    tampered['user|p1|slack'].ct = Buffer.from(tampered['user|p1|slack'].ct, 'base64').map((b, i) => (i === 0 ? b ^ 1 : b)).toString('base64')
    fs.writeFileSync(file, JSON.stringify(tampered))
    expect(createVault(file, key).get('user|p1|slack')).toBeNull()
  })

  it('refuses to start without a proper key', () => {
    expect(() => loadConfig({ TOKEN_KEY: 'too-short' })).toThrow(/TOKEN_KEY/)
    expect(() => loadConfig({})).toThrow(/broker:init/)
  })
})
