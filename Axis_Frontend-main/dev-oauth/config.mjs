import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const list = (value, fallback) => (value ?? fallback).split(/[\s,]+/).filter(Boolean)

/**
 * Everything the helper needs, read from environment variables (see .env.example).
 * Fails loudly on a missing encryption key rather than storing tokens unprotected.
 */
export function loadConfig(env = process.env) {
  const tokenKey = Buffer.from(env.TOKEN_KEY ?? '', 'base64')
  if (tokenKey.length !== 32) throw new Error('TOKEN_KEY is missing or is not 32 random bytes (base64). Run: npm run broker:init')

  const publicUrl = new URL(env.PUBLIC_URL ?? 'http://localhost:8787')
  return {
    host: env.HOST ?? '127.0.0.1', // loopback only: nothing else on the network can reach it
    port: Number(env.PORT || publicUrl.port || 8787),
    /** where Slack / GitHub send the user back; must match the redirect URL registered with each app */
    publicUrl,
    /** the only web origins allowed to call the helper (the A.X.I.S. frontend) */
    appOrigins: list(env.APP_ORIGINS, 'http://localhost:5173,http://localhost:5174').map((o) => new URL(o).origin),
    tokenKey,
    vaultPath: env.VAULT_PATH ?? path.join(here, 'data', 'vault.json'),
    stateTtlMs: 10 * 60_000,
    leaseMs: 10 * 60_000,
    providers: {
      slack: {
        clientId: env.SLACK_CLIENT_ID,
        clientSecret: env.SLACK_CLIENT_SECRET,
        scopes: list(env.SLACK_USER_SCOPES, 'channels:read,groups:read,channels:history,groups:history,users:read'),
        urls: {
          authorize: env.SLACK_AUTHORIZE_URL ?? 'https://slack.com/oauth/v2/authorize',
          token: env.SLACK_TOKEN_URL ?? 'https://slack.com/api/oauth.v2.access',
          revoke: env.SLACK_REVOKE_URL ?? 'https://slack.com/api/auth.revoke',
        },
      },
      github: {
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
        scopes: list(env.GITHUB_SCOPES, 'repo'),
        urls: {
          authorize: env.GITHUB_AUTHORIZE_URL ?? 'https://github.com/login/oauth/authorize',
          token: env.GITHUB_TOKEN_URL ?? 'https://github.com/login/oauth/access_token',
          api: env.GITHUB_API_URL ?? 'https://api.github.com',
        },
      },
    },
  }
}

export const isConfigured = (provider) => Boolean(provider.clientId && provider.clientSecret)
