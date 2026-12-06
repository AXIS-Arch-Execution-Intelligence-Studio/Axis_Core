import { useQuery } from '@tanstack/react-query'
import { Check, ChevronRight, CircleAlert, Loader2, LockKeyhole, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { PageHeader, Spinner } from '../components/Layouts'
import { Button, Card, Dot, ErrorState, Input, Logo, Modal, Toggle } from '../components/ui'
import { FetchedPanels } from '../features/integrations/FetchedPanels'
import { useConnect, useDisconnect, useIntegrations, useIsSyncing, useToggleSource } from '../features/integrations/hooks'
import { api, usingMock } from '../lib/api'
import { BROKER_URL } from '../lib/api/broker'
import { SYNC_INTERVAL_MS } from '../lib/config'
import { connectorFor } from '../lib/connectors'
import { clearDevToken, setDevToken } from '../lib/connectors/devTokens'
import { openOAuthPopup } from '../lib/oauthPopup'
import { PROVIDER_COPY } from '../lib/providerCopy'
import { syncIntegration, unblockSync } from '../lib/sync'
import { nextSyncAt, useNow } from '../lib/useSyncScheduler'
import { cn, timeAgo } from '../lib/util'
import type { Integration, Platform } from '../types'
import { toast, useUi } from '../ui'

const PLATFORMS: Platform[] = ['slack', 'github']
const SYNC_MINUTES = SYNC_INTERVAL_MS / 60_000

/* ---------- connect / edit dialog ---------- */

type Step = 'intro' | 'waiting' | 'sources'

function Stepper({ step, sourceLabel }: { step: Step; sourceLabel: string }) {
  const steps = [
    ['Authorize', step === 'intro' || step === 'waiting'],
    [`Choose ${sourceLabel}`, step === 'sources'],
  ] as const
  return (
    <ol className="mb-5 flex items-center gap-2 text-[11px]" aria-label="Progress">
      {steps.map(([label, active], i) => (
        <li key={label} className="flex items-center gap-2">
          {i > 0 && <ChevronRight className="size-3 text-faint" />}
          <span
            className={cn(
              'grid size-5 place-items-center rounded-full border font-mono text-[10px]',
              active ? 'border-accent bg-accent text-accent-ink' : i === 0 && step === 'sources' ? 'border-accent/50 text-accent-strong' : 'border-line-strong text-faint',
            )}
          >
            {i === 0 && step === 'sources' ? <Check className="size-3" /> : i + 1}
          </span>
          <span className={active ? 'font-medium text-ink' : 'text-muted'}>{label}</span>
        </li>
      ))}
    </ol>
  )
}

/** Development-only escape hatch: connect with a token you paste, while Core's OAuth does not exist yet. */
function TokenField({ platform, onVerified }: { platform: Platform; onVerified: () => void }) {
  const meta = PROVIDER_COPY[platform]
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const verify = async () => {
    setBusy(true)
    setError(null)
    setDevToken(platform, token.trim())
    try {
      await (await connectorFor(platform, token.trim())).identify(token.trim())
      onVerified()
    } catch (e) {
      clearDevToken(platform)
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="mt-4 rounded border border-line bg-panel/50 px-3 py-2 text-xs text-muted">
      <summary className="cursor-pointer select-none">Use an access token instead (development)</summary>
      <p className="mt-2 text-[11px] leading-relaxed text-faint">{meta.tokenHint} It is kept for this browser tab only.</p>
      <div className="mt-2 flex gap-2">
        <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste token" className="h-8 text-xs" aria-label={`${meta.name} access token`} />
        <Button size="sm" variant="secondary" onClick={verify} disabled={!token.trim() || busy}>
          {busy ? 'Checking…' : 'Verify'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[11px] text-danger">
          {error}
        </p>
      )}
    </details>
  )
}

function ConnectDialog({ pid, platform, existing, onClose }: { pid: string; platform: Platform; existing?: Integration; onClose: () => void }) {
  const meta = PROVIDER_COPY[platform]
  const editing = !!existing?.connected
  const connect = useConnect(pid, platform)

  const [step, setStep] = useState<Step>(editing ? 'sources' : 'intro')
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string[] | null>(null)
  const [filter, setFilter] = useState('')
  const popup = useRef<ReturnType<typeof openOAuthPopup> | null>(null)

  // after authorization: lease a token, check it, and list what can be monitored — all through the connector
  const discovery = useQuery({
    queryKey: ['discover', pid, platform],
    queryFn: async () => {
      const { token } = await api.integrations.leaseToken(pid, platform)
      const connector = await connectorFor(platform, token)
      const [who, options] = await Promise.all([connector.identify(token), connector.listSources(token)])
      return { account: who.account, options }
    },
    enabled: step === 'sources',
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const options = discovery.data?.options ?? []
  const chosen = picked ?? (editing ? existing!.sources.filter((s) => s.active).map((s) => s.id) : [])
  const shown = options.filter((o) => o.name.toLowerCase().includes(filter.trim().toLowerCase()))

  const close = () => {
    popup.current?.close()
    onClose()
  }

  const authorize = async () => {
    setError(null)
    setStep('waiting')
    // the popup opens right now (inside the click); Core's authorize URL loads into it when it arrives
    popup.current = openOAuthPopup(api.integrations.authorizeUrl(pid, platform), platform)
    const result = await popup.current.done
    if (result.ok) return setStep('sources')
    // some provider pages cut the link to this window, so "closed" can still mean "finished" — but only if THIS attempt finished
    if (result.reason === 'closed') {
      const state = new URL(await popup.current.url.catch(() => ''), window.location.href).searchParams.get('state')
      if (state && (await api.integrations.signInCompleted(pid, platform, state).catch(() => false))) return setStep('sources')
    }
    setStep('intro')
    setError(
      result.reason === 'blocked'
        ? 'Your browser blocked the popup. Allow popups for this app and try again.'
        : result.reason === 'denied'
          ? `${meta.name} ${meta.noun} was not connected.`
          : result.reason === 'timeout'
            ? 'Authorization timed out. Please try again.'
            : result.reason === 'error'
              ? (result.message ?? 'Could not start authorization.')
              : 'The window was closed before authorization finished.',
    )
  }

  const finish = async () => {
    try {
      await connect.mutateAsync({ account: discovery.data!.account, sources: options.filter((o) => chosen.includes(o.id)) })
    } catch (e) {
      return toast((e as Error).message, 'error')
    }
    unblockSync(pid, platform)
    toast(
      editing
        ? `Now watching ${chosen.length} ${chosen.length === 1 ? meta.sourceNoun : meta.sourceLabel}.`
        : `${meta.name} connected. Checking ${chosen.length} ${chosen.length === 1 ? meta.sourceNoun : meta.sourceLabel} every ${SYNC_MINUTES} minutes.`,
    )
    onClose()
    // pull right away; failures surface the same way as scheduled ones
    syncIntegration(pid, platform).catch((e: Error) => toast(`${meta.name} sync failed: ${e.message}`, 'error'))
  }

  const allOn = shown.length > 0 && shown.every((o) => chosen.includes(o.id))

  return (
    <Modal
      open
      onClose={close}
      title={editing ? `Choose ${meta.sourceLabel}` : `Connect ${meta.name}`}
      width="max-w-[460px]"
      footer={
        step === 'sources' ? (
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button onClick={finish} disabled={chosen.length === 0 || connect.isPending || !discovery.data}>
              {connect.isPending ? 'Saving…' : editing ? 'Save' : `Start syncing${chosen.length > 0 ? ` (${chosen.length})` : ''}`}
            </Button>
          </>
        ) : step === 'waiting' ? (
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button onClick={authorize}>
              <LockKeyhole className="size-3.5" /> Continue to {meta.name}
            </Button>
          </>
        )
      }
    >
      {!editing && <Stepper step={step} sourceLabel={meta.sourceLabel} />}

      {step === 'intro' && (
        <div>
          <div className="mb-5 flex items-center justify-center gap-3">
            <Logo size={20} tile />
            <span className="text-faint">⇄</span>
            <span className="grid size-[38px] place-items-center rounded-xl border border-line-strong/60 bg-bg text-accent-strong">
              <meta.Icon className="size-5" />
            </span>
          </div>
          <p className="mb-2.5 text-xs font-medium text-ink/90">A.X.I.S. will be able to</p>
          <ul className="space-y-2">
            {meta.scopes.map((s) => (
              <li key={s} className="flex items-center gap-2 text-xs text-muted">
                <Check className="size-3.5 shrink-0 text-accent" /> {s}
              </li>
            ))}
          </ul>
          <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-faint">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" /> You sign in on {meta.name}&apos;s own page in a popup. A.X.I.S. never sees your password. {meta.switchHint}
          </p>
          {error && (
            <p role="alert" className="mt-4 flex items-start gap-2 rounded border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {error}
            </p>
          )}
          {import.meta.env.DEV && usingMock && !BROKER_URL && <TokenField platform={platform} onVerified={() => setStep('sources')} />}
        </div>
      )}

      {step === 'waiting' && (
        <div className="flex flex-col items-center py-4 text-center">
          <Loader2 className="size-7 animate-spin text-accent" />
          <p className="mt-4 text-[13px] font-medium">Waiting for authorization…</p>
          <p className="mt-1 text-xs text-muted">Finish signing in to {meta.name} in the popup window.</p>
          <button onClick={() => popup.current?.focus()} className="mt-3 text-xs text-accent-strong hover:underline">
            Bring the window to the front
          </button>
        </div>
      )}

      {step === 'sources' && (
        <div>
          {discovery.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted">
              <Loader2 className="size-4 animate-spin text-accent" /> Loading your {meta.sourceLabel}…
            </div>
          ) : discovery.isError ? (
            <div role="alert" className="space-y-3 text-xs">
              <p className="flex items-start gap-2 rounded border border-danger/30 bg-danger/10 px-3 py-2 text-danger">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {(discovery.error as Error).message}
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => discovery.refetch()}>
                  Try again
                </Button>
                {!editing && (
                  <Button size="sm" variant="ghost" onClick={() => setStep('intro')}>
                    Back
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs text-muted">Pick the {meta.sourceLabel} to watch. You can change this later.</p>
                <button
                  onClick={() => setPicked(allOn ? chosen.filter((id) => !shown.some((o) => o.id === id)) : [...new Set([...chosen, ...shown.map((o) => o.id)])])}
                  className="shrink-0 text-xs text-accent-strong hover:underline"
                >
                  {allOn ? 'Clear' : 'Select all'}
                </button>
              </div>
              {options.length > 8 && (
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
                  <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Search ${meta.sourceLabel}`} aria-label={`Search ${meta.sourceLabel}`} className="h-8 pl-8 text-xs" />
                </div>
              )}
              {options.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted">No {meta.sourceLabel} found for this connection.</p>
              ) : (
                <ul className="max-h-64 space-y-1.5 overflow-auto">
                  {shown.map((o) => {
                    const on = chosen.includes(o.id)
                    return (
                      <li key={o.id}>
                        <label
                          className={cn(
                            'flex cursor-pointer items-center justify-between rounded border px-3 py-2.5 transition-colors',
                            on ? 'border-accent/50 bg-accent/5' : 'border-line hover:border-line-strong',
                          )}
                        >
                          <span className="font-mono text-xs">{o.name}</span>
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() => setPicked(on ? chosen.filter((x) => x !== o.id) : [...chosen, o.id])}
                            className="size-4 accent-emerald-500"
                          />
                        </label>
                      </li>
                    )
                  })}
                </ul>
              )}
              {chosen.length === 0 && options.length > 0 && <p className="mt-3 text-xs text-warn">Select at least one {meta.sourceNoun} to monitor.</p>}
            </>
          )}
        </div>
      )}
    </Modal>
  )
}

/* ---------- integration card ---------- */

function IntegrationCard({ pid, platform, onConnect, onEdit }: { pid: string; platform: Platform; onConnect: () => void; onEdit: () => void }) {
  const meta = PROVIDER_COPY[platform]
  const integ = useIntegrations(pid).data![platform]
  const syncing = useIsSyncing(pid, platform)
  const status = useUi((s) => s.syncStatus[`${pid}:${platform}`])
  const failure = useUi((s) => s.syncError[`${pid}:${platform}`])
  const toggle = useToggleSource(pid, platform)
  const disconnect = useDisconnect(pid, platform)
  const [confirm, setConfirm] = useState(false)
  const now = useNow()

  const next = nextSyncAt(integ.lastSync)
  const msLeft = next ? Math.max(0, next - Math.max(now, integ.lastSync ? new Date(integ.lastSync).getTime() : now)) : null
  const minsLeft = msLeft === null ? null : Math.min(SYNC_MINUTES, Math.round(msLeft / 60_000))

  const runSync = async () => {
    try {
      const out = await syncIntegration(pid, platform)
      if (out === null) return
      toast(
        out.items === 0
          ? 'Up to date — nothing new.'
          : `${out.items} new item${out.items === 1 ? '' : 's'} synced${out.newRules.length ? ` · New rule: ${out.newRules[0]}` : ''}.`,
        out.items === 0 ? 'info' : 'success',
      )
    } catch (e) {
      toast(`${meta.name} sync failed: ${(e as Error).message}`, 'error')
    }
  }

  return (
    <Card className={cn('flex flex-col p-5', integ.connected && 'border-accent/30')}>
      <div className="flex items-start justify-between">
        <span className="grid size-10 place-items-center rounded border border-line-strong/70 bg-panel text-accent-strong">
          <meta.Icon className="size-5" />
        </span>
        <span className={cn('flex items-center gap-1.5 font-mono text-[10px]', integ.connected ? 'text-accent-strong' : 'text-faint')}>
          <Dot tone={integ.connected ? 'accent' : 'muted'} pulse={integ.connected} />
          {integ.connected ? 'Connected' : 'Not connected'}
        </span>
      </div>
      <h3 className="mt-4 text-[17px] font-medium tracking-tight">{meta.cardName}</h3>

      {!integ.connected ? (
        <>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">{meta.blurb}</p>
          <div className="mt-auto pt-6">
            <Button className="w-full" onClick={onConnect}>
              {meta.connectLabel}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-0.5 font-mono text-[11px] text-muted">{integ.account}</p>
          <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
            {syncing ? (
              <>
                <Loader2 className="size-3 animate-spin text-accent" /> {status ?? 'Syncing…'}
              </>
            ) : (
              <>
                Synced {integ.lastSync ? timeAgo(integ.lastSync).toLowerCase() : 'never'}
                <span className="text-faint">·</span>
                {msLeft !== null && msLeft <= 0 ? 'next sync due' : minsLeft === 0 ? 'next in <1 min' : `next in ${minsLeft} min`}
              </>
            )}
          </p>

          {failure && !syncing && (
            <div role="alert" className="mt-3 rounded border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              <p className="leading-relaxed">{failure.message}</p>
              {failure.needsReauth && (
                <button onClick={onConnect} className="mt-1.5 font-medium underline underline-offset-2">
                  Connect again
                </button>
              )}
            </div>
          )}

          <div className="mt-4 flex items-center justify-between px-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-faint">Watching</span>
            <button onClick={onEdit} className="text-xs text-accent-strong hover:underline">
              Change
            </button>
          </div>
          <ul className="mt-1 space-y-0.5">
            {integ.sources.map((s) => (
              <li key={s.id} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-raised/60">
                <span className={cn('font-mono text-xs', s.active ? 'text-ink' : 'text-faint')}>{s.name}</span>
                <Toggle checked={s.active} onChange={(active) => toggle.mutate({ sourceId: s.id, active })} label={`Monitor ${s.name}`} />
              </li>
            ))}
          </ul>

          <div className="mt-auto flex gap-2 pt-5">
            <Button className="flex-1" variant="secondary" onClick={runSync} disabled={syncing}>
              <RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} /> Sync now
            </Button>
            <Button variant="ghost" onClick={() => setConfirm(true)}>
              Disconnect
            </Button>
          </div>
        </>
      )}

      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Disconnect ${meta.name}?`}
        description="Syncing stops. Rules already extracted stay in the graph with their source links."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={disconnect.isPending}
              onClick={async () => {
                await disconnect.mutateAsync()
                unblockSync(pid, platform)
                setConfirm(false)
                toast(`${meta.name} disconnected.`, 'info')
              }}
            >
              Disconnect
            </Button>
          </>
        }
      />
    </Card>
  )
}

export function IntegrationsPage() {
  const { pid = '' } = useParams()
  const { data, isLoading, error, refetch } = useIntegrations(pid)
  const [dialog, setDialog] = useState<{ platform: Platform; edit: boolean } | null>(null)

  return (
    <div className="mx-auto max-w-4xl px-8 py-9">
      <PageHeader
        title="Integrations Hub"
        description={`Connect Slack and GitHub. A.X.I.S. checks them every ${SYNC_MINUTES} minutes for new decisions and turns them into rules.`}
      />
      {isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorState error={error} onRetry={() => refetch()} what="integrations" />
      ) : (
        <div className="grid items-stretch gap-4 md:grid-cols-2">
          {PLATFORMS.map((p) => (
            <IntegrationCard key={p} pid={pid} platform={p} onConnect={() => setDialog({ platform: p, edit: false })} onEdit={() => setDialog({ platform: p, edit: true })} />
          ))}
        </div>
      )}
      {data && <FetchedPanels pid={pid} />}
      {dialog && data && (
        <ConnectDialog
          key={`${dialog.platform}-${dialog.edit}`}
          pid={pid}
          platform={dialog.platform}
          existing={dialog.edit ? data[dialog.platform] : undefined}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
