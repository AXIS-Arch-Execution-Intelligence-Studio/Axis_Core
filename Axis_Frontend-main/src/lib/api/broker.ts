import type { Platform } from '../../types'
import { ApiError } from './http'
import { getSession } from './session'

/**
 * Client for the sign-in helper in dev-oauth/ (it holds the Slack / GitHub client secrets). Only used by the mock
 * backend: the real Core backend serves these same routes itself, so httpApi talks to Core directly.
 */
export const BROKER_URL = (import.meta.env.VITE_AUTH_BROKER_URL as string | undefined)?.replace(/\/$/, '')

const route = (pid: string, provider: Platform, tail = '') => `/projects/${encodeURIComponent(pid)}/integrations/${provider}${tail}`

async function call<T>(method: string, path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(BROKER_URL + path, { method, headers: { 'X-Axis-User': getSession()?.accessToken ?? '' } })
  } catch {
    throw new ApiError(0, 'The sign-in helper is not running. Start it with “npm run broker”.')
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { detail?: string }
    throw new ApiError(res.status, body.detail ?? res.statusText)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

export const broker = BROKER_URL
  ? {
      authorizeUrl: async (pid: string, provider: Platform) => (await call<{ url: string }>('GET', route(pid, provider, '/authorize'))).url,
      signInCompleted: async (pid: string, provider: Platform, state: string) =>
        (await call<{ completed: boolean }>('GET', route(pid, provider, `/status?state=${encodeURIComponent(state)}`))).completed,
      lease: (pid: string, provider: Platform) => call<{ token: string; expiresAt: string }>('POST', route(pid, provider, '/token-lease')),
      revoke: (pid: string, provider: Platform) => call<void>('DELETE', route(pid, provider)),
    }
  : null
