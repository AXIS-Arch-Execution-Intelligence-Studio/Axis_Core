import { getSession, SESSION_EXPIRED_EVENT, setSession, type Session } from './session'

/** Core backend base URL. When unset the app runs on the mock adapter. */
export const CORE_URL = (import.meta.env.VITE_CORE_API_URL as string | undefined)?.replace(/\/$/, '')

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

interface Options {
  body?: unknown
  form?: FormData
  /** false for login / signup, where a 401 means "wrong credentials", not "session expired" */
  auth?: boolean
  timeoutMs?: number
}

let refreshing: Promise<boolean> | null = null

/** One refresh at a time, even if several requests hit a 401 together. */
function refreshSession(): Promise<boolean> {
  const current = getSession()
  if (!current?.refreshToken) return Promise.resolve(false)
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${CORE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      })
      if (!res.ok) return false
      setSession((await res.json()) as Session)
      return true
    } catch {
      return false
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

export async function request<T>(method: string, path: string, opts: Options = {}, retried = false): Promise<T> {
  const { body, form, auth = true, timeoutMs = 15_000 } = opts
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  const headers: Record<string, string> = {}
  const token = getSession()?.accessToken
  if (auth && token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let res: Response
  try {
    res = await fetch(`${CORE_URL}${path}`, {
      method,
      headers,
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal: ctl.signal,
    })
  } catch (e) {
    throw new ApiError(0, (e as Error).name === 'AbortError' ? 'The server took too long to respond.' : 'The A.X.I.S. server is not reachable.')
  } finally {
    clearTimeout(timer)
  }

  if (res.status === 401 && auth && token) {
    if (!retried && (await refreshSession())) return request<T>(method, path, opts, true)
    setSession(null)
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { detail?: string; message?: string }
    throw new ApiError(res.status, data.detail ?? data.message ?? res.statusText)
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T)
}
