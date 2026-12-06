import { Check, ShieldCheck } from 'lucide-react'
import { useParams } from 'react-router-dom'
import { Logo } from '../components/ui'
import { PROVIDER_COPY } from '../lib/providerCopy'
import { reportOAuthResult } from '../lib/oauthPopup'

/**
 * Development stand-in for the provider's consent screen. In production the popup points at the
 * Core backend's /authorize URL instead, and Core's callback page posts the same message.
 */
export function MockOAuthPage() {
  const { provider = 'slack' } = useParams()
  const meta = PROVIDER_COPY[provider === 'github' ? 'github' : 'slack']

  return (
    <div className="glow-bg grid min-h-full place-items-center bg-bg px-4 py-8">
      <div className="w-full max-w-[400px] rounded-xl border border-line bg-surface p-7 shadow-2xl">
        <div className="mb-5 flex items-center justify-center gap-3">
          <Logo size={22} tile />
          <span className="text-faint">⇄</span>
          <span className="grid size-[42px] place-items-center rounded-xl border border-line-strong/60 bg-bg text-accent-strong">
            <meta.Icon className="size-5" />
          </span>
        </div>
        <h1 className="text-center text-[17px] font-semibold tracking-tight">Authorize A.X.I.S.</h1>
        <p className="mt-1 text-center text-xs text-muted">to read from your {meta.noun} (read-only)</p>

        <ul className="mt-5 space-y-2 rounded-lg border border-line bg-panel p-3.5">
          {meta.scopes.map((s) => (
            <li key={s} className="flex items-center gap-2 text-xs text-ink/90">
              <Check className="size-3.5 shrink-0 text-accent" /> {s}
            </li>
          ))}
        </ul>

        <div className="mt-6 flex gap-2">
          <button
            onClick={() => reportOAuthResult(meta.id, false, 'Authorization was denied.')}
            className="h-10 flex-1 rounded border border-line-strong bg-panel text-[13px] font-medium hover:bg-raised"
          >
            Cancel
          </button>
          <button
            onClick={() => reportOAuthResult(meta.id, true)}
            className="h-10 flex-1 rounded bg-accent text-[13px] font-medium text-accent-ink hover:bg-accent-strong"
          >
            Allow
          </button>
        </div>
        <p className="mt-4 flex items-center justify-center gap-1.5 text-center font-mono text-[10px] text-faint">
          <ShieldCheck className="size-3" /> Development consent page — no real account is used
        </p>
      </div>
    </div>
  )
}
