import { ExternalLink, Inbox, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Badge, Card, EmptyState } from '../../components/ui'
import { PROVIDER_COPY } from '../../lib/providerCopy'
import { cn, formatTime, shortAgo } from '../../lib/util'
import type { Platform } from '../../types'
import { fetchedKey, useFetchedLog, type FetchedItem } from './fetchedLog'

const TYPE_TONE = {
  message: 'accent',
  thread_reply: 'accent',
  pull_request: 'info',
  pr_review: 'info',
  pr_comment: 'muted',
  issue: 'warn',
  issue_comment: 'muted',
} as const

const PAGE = 25

function Item({ item }: { item: FetchedItem }) {
  const e = item.evidence
  return (
    <li className="rounded-md border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={TYPE_TONE[e.evidenceType]}>{e.evidenceType.replace('_', ' ')}</Badge>
        {e.itemStatus !== 'active' && <Badge tone="muted">{e.itemStatus}</Badge>}
        <span className="font-mono text-[10px] text-muted">{item.source}</span>
        <span className="ml-auto font-mono text-[10px] text-faint" title={`Fetched ${formatTime(item.fetchedAt)}`}>
          {formatTime(e.createdAt)}
        </span>
      </div>
      <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink/90">{e.content}</p>
      <div className="mt-2 flex items-center gap-3 font-mono text-[10px] text-faint">
        <span>{e.author ? (e.author.handle ? `@${e.author.handle}` : e.author.name) : 'unknown author'}</span>
        {e.url && (
          <a href={e.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-strong hover:underline">
            <ExternalLink className="size-3" /> original
          </a>
        )}
      </div>
      <details className="group mt-2">
        <summary className="cursor-pointer select-none font-mono text-[10px] text-muted hover:text-ink">Full structure (JSON)</summary>
        <pre className="mt-2 max-h-64 overflow-auto rounded border border-line bg-bg p-3 font-mono text-[11px] leading-relaxed text-ink/90">{JSON.stringify(e, null, 2)}</pre>
      </details>
    </li>
  )
}

function Panel({ pid, provider }: { pid: string; provider: Platform }) {
  const meta = PROVIDER_COPY[provider]
  const items = useFetchedLog((s) => s.items[fetchedKey(pid, provider)]) ?? []
  const clear = useFetchedLog((s) => s.clear)
  const [shown, setShown] = useState(PAGE)

  const byType = items.reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.evidence.evidenceType]: (acc[i.evidence.evidenceType] ?? 0) + 1 }), {})
  const bySource = items.reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.source]: (acc[i.source] ?? 0) + 1 }), {})
  const last = items.reduce<string | null>((max, i) => (max === null || i.fetchedAt > max ? i.fetchedAt : max), null)

  return (
    <Card className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h3 className="flex items-center gap-2 text-[15px] font-medium tracking-tight">
          <meta.Icon className="size-4 text-accent-strong" /> {meta.name} data
          <span className="rounded bg-raised px-1.5 font-mono text-[10px] text-muted">{items.length}</span>
        </h3>
        {items.length > 0 && (
          <button onClick={() => clear(pid, provider)} className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink" aria-label={`Clear ${meta.name} data`}>
            <Trash2 className="size-3.5" /> Clear
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="p-4">
          <EmptyState icon={<Inbox className="size-5" />} title="Nothing fetched yet" body={`Items pulled from ${meta.name} show up here after a sync.`} />
        </div>
      ) : (
        <>
          <div className="space-y-2 border-b border-line px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {Object.entries(byType).map(([type, n]) => (
                <Badge key={type} tone={TYPE_TONE[type as keyof typeof TYPE_TONE]}>
                  {type.replace('_', ' ')} · {n}
                </Badge>
              ))}
            </div>
            <p className="font-mono text-[10px] text-faint">
              {Object.entries(bySource)
                .map(([s, n]) => `${s} (${n})`)
                .join(' · ')}
              {last && ` · last fetch ${shortAgo(last)}`}
            </p>
          </div>
          <ul className={cn('max-h-[560px] space-y-2 overflow-auto p-3')}>
            {items.slice(0, shown).map((i) => (
              <Item key={i.evidence.externalId} item={i} />
            ))}
            {items.length > shown && (
              <li>
                <button onClick={() => setShown((n) => n + PAGE)} className="w-full rounded border border-line py-2 text-xs text-muted hover:text-ink">
                  Show {Math.min(PAGE, items.length - shown)} more
                </button>
              </li>
            )}
          </ul>
        </>
      )}
    </Card>
  )
}

/** Two areas, one per provider, showing exactly what was pulled and how it is structured. */
export function FetchedPanels({ pid }: { pid: string }) {
  return (
    <div className="mt-8 grid items-start gap-4 lg:grid-cols-2">
      <Panel pid={pid} provider="slack" />
      <Panel pid={pid} provider="github" />
    </div>
  )
}
