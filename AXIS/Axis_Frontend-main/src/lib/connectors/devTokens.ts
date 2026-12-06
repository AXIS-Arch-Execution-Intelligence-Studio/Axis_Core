import type { Platform } from '../../types'

/**
 * Development only: lets a developer connect a real Slack / GitHub token while Core's OAuth does not exist yet.
 * Kept in sessionStorage (gone when the tab closes), never sent anywhere except to that provider's API.
 * Production tokens come from Core's token lease and never touch storage.
 */
const key = (p: Platform) => `axis-dev-token-${p}`

export function getDevToken(p: Platform): string | null {
  try {
    return sessionStorage.getItem(key(p))
  } catch {
    return null
  }
}

export function setDevToken(p: Platform, token: string) {
  try {
    sessionStorage.setItem(key(p), token)
  } catch {
    /* the token then only lasts for this page load */
  }
}

export function clearDevToken(p: Platform) {
  try {
    sessionStorage.removeItem(key(p))
  } catch {
    /* ignore */
  }
}
