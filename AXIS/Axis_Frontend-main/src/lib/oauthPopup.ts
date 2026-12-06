import { OAUTH_ORIGINS } from './config'

export interface OAuthMessage {
  type: 'axis:oauth'
  provider: string
  ok: boolean
  error?: string
}

export type OAuthOutcome = { ok: true } | { ok: false; reason: 'blocked' | 'closed' | 'denied' | 'timeout' | 'error'; message?: string }

const TIMEOUT_MS = 5 * 60_000
const CHANNEL = 'axis-oauth'

/**
 * Opens a centered consent popup and resolves when the callback page reports back with postMessage
 * (or when the user closes the window). The callback page runs on the Core backend, which has already
 * exchanged the code for a token — the app never sees a client secret or a long-lived token.
 */
export function openOAuthPopup(
  target: string | Promise<string>,
  provider: string,
): { done: Promise<OAuthOutcome>; /** the address the popup was sent to */ url: Promise<string>; focus: () => void; close: () => void } {
  const w = 520
  const h = 680
  const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2)
  const top = Math.max(0, window.screenY + (window.outerHeight - h) / 2)
  // opened synchronously inside the click so popup blockers allow it; the real URL is filled in once known
  const popup = window.open('about:blank', `axis-oauth-${provider}`, `popup=yes,width=${w},height=${h},left=${left},top=${top}`)

  if (!popup) {
    return { done: Promise.resolve({ ok: false, reason: 'blocked' }), url: Promise.resolve(''), focus: () => undefined, close: () => undefined }
  }

  let cleanup = () => undefined as void
  const done = new Promise<OAuthOutcome>((resolve) => {
    const finish = (o: OAuthOutcome) => {
      cleanup()
      resolve(o)
    }
    const handle = (m: OAuthMessage | undefined) => {
      if (!m || m.type !== 'axis:oauth' || m.provider !== provider) return
      finish(m.ok ? { ok: true } : { ok: false, reason: 'denied', message: m.error })
    }
    // the page that reports back lives where the provider redirects to; learn that from the sign-in address we were given
    const trusted = new Set(OAUTH_ORIGINS)
    const onMessage = (e: MessageEvent<OAuthMessage>) => {
      if (trusted.has(e.origin)) handle(e.data)
    }
    // same-origin fallback for popups that lose their opener (e.g. some desktop webviews)
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null
    if (channel) channel.onmessage = (e: MessageEvent<OAuthMessage>) => handle(e.data)
    // give a late message a moment to arrive before treating a closed window as 'cancelled'
    const poll = window.setInterval(() => {
      if (popup.closed) window.setTimeout(() => finish({ ok: false, reason: 'closed' }), 600)
    }, 500)
    const timer = window.setTimeout(() => finish({ ok: false, reason: 'timeout' }), TIMEOUT_MS)
    Promise.resolve(target)
      .then((url) => {
        try {
          const redirect = new URL(url, window.location.href).searchParams.get('redirect_uri')
          if (redirect) trusted.add(new URL(redirect).origin)
        } catch {
          /* not a standard sign-in address: keep the default origins */
        }
        if (!popup.closed) popup.location.href = url
      })
      .catch((e: Error) => finish({ ok: false, reason: 'error', message: e.message }))

    window.addEventListener('message', onMessage)
    cleanup = () => {
      window.removeEventListener('message', onMessage)
      channel?.close()
      window.clearInterval(poll)
      window.clearTimeout(timer)
      if (!popup.closed) popup.close()
    }
  })

  return { done, url: Promise.resolve(target), focus: () => popup.focus(), close: () => cleanup() }
}

/** Used by the callback page: tell the opener how it went, then close. */
export function reportOAuthResult(provider: string, ok: boolean, error?: string) {
  const msg: OAuthMessage = { type: 'axis:oauth', provider, ok, error }
  window.opener?.postMessage(msg, window.location.origin)
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(CHANNEL)
    ch.postMessage(msg)
    ch.close()
  }
  window.close()
  // not opened by a script (cannot close itself): go back to the app instead of leaving a dead page
  window.setTimeout(() => window.location.assign('/'), 250)
}
