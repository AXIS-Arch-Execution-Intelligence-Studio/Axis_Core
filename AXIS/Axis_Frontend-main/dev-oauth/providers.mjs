/** A provider refused or failed an exchange. `code` is the provider's own short error name (never a secret). */
export class ProviderError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

const json = async (res) => {
  try {
    return await res.json()
  } catch {
    throw new ProviderError('bad_response')
  }
}

/**
 * What differs between Slack and GitHub: the sign-in address, how a one-time code becomes a token, and how a token
 * is revoked. The client secret is used only inside `exchange` / `revoke`, on this server.
 */
export const providers = {
  slack: {
    authorizeUrl(p, { redirectUri, state }) {
      const u = new URL(p.urls.authorize)
      u.search = new URLSearchParams({ client_id: p.clientId, user_scope: p.scopes.join(','), redirect_uri: redirectUri, state }).toString()
      return u.href
    },
    async exchange(p, { code, redirectUri }) {
      const res = await fetch(p.urls.token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: p.clientId, client_secret: p.clientSecret, code, redirect_uri: redirectUri }),
      })
      const j = await json(res)
      if (!j.ok) throw new ProviderError(String(j.error ?? 'oauth_failed'))
      const token = j.authed_user?.access_token ?? j.access_token
      if (!token) throw new ProviderError('no_token')
      return { token, scope: j.authed_user?.scope ?? j.scope ?? '', account: j.team?.name ?? null }
    },
    async revoke(p, { token }) {
      await fetch(p.urls.revoke, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
    },
  },

  github: {
    authorizeUrl(p, { redirectUri, state }) {
      const u = new URL(p.urls.authorize)
      u.search = new URLSearchParams({ client_id: p.clientId, scope: p.scopes.join(' '), redirect_uri: redirectUri, state, allow_signup: 'false' }).toString()
      return u.href
    },
    async exchange(p, { code, redirectUri }) {
      const res = await fetch(p.urls.token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ client_id: p.clientId, client_secret: p.clientSecret, code, redirect_uri: redirectUri }),
      })
      const j = await json(res)
      if (j.error || !j.access_token) throw new ProviderError(String(j.error ?? 'no_token'))
      return { token: j.access_token, scope: j.scope ?? '', account: null }
    },
    async revoke(p, { token }) {
      const basic = Buffer.from(`${p.clientId}:${p.clientSecret}`).toString('base64')
      await fetch(`${p.urls.api}/applications/${p.clientId}/grant`, {
        method: 'DELETE',
        headers: { Authorization: `Basic ${basic}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_token: token }),
      })
    },
  },
}
