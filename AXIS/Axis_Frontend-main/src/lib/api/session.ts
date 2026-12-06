export interface Session {
  accessToken: string
  refreshToken?: string
}

export const SESSION_KEY = 'axis-session'
const KEY = SESSION_KEY

export function getSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Session) : null
  } catch {
    return null
  }
}

export function setSession(session: Session | null) {
  try {
    if (session) localStorage.setItem(KEY, JSON.stringify(session))
    else localStorage.removeItem(KEY)
  } catch {
    /* storage unavailable: the session just won't survive a reload */
  }
}

/** Fired when the backend rejects our token and it cannot be refreshed. */
export const SESSION_EXPIRED_EVENT = 'axis:session-expired'
