import { Check, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { PageHeader, Spinner } from '../components/Layouts'
import { Badge, EmptyState, ErrorState, Input } from '../components/ui'
import { cn, formatTime } from '../lib/util'
import { useAudit } from '../features/audit/hooks'
import type { AuditEntry } from '../types'

const KIND = {
  hitl: { label: 'Decision', tone: 'warn' },
  context: { label: 'Context', tone: 'accent' },
  drift: { label: 'Drift', tone: 'danger' },
  system: { label: 'System', tone: 'muted' },
} as const

export function AuditPage() {
  const { data: rows = [], isLoading, error, refetch } = useAudit()
  const [kind, setKind] = useState<'all' | AuditEntry['kind']>('all')
  const [query, setQuery] = useState('')

  const visible = rows.filter(
    (r) =>
      (kind === 'all' || r.kind === kind) &&
      (!query.trim() || `${r.request} ${r.projectName} ${r.agent} ${r.constraintRef ?? ''}`.toLowerCase().includes(query.toLowerCase())),
  )

  return (
    <div className="mx-auto max-w-4xl px-8 py-9">
      <PageHeader title="Audit Logs" />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search requests, projects, agents…"
          aria-label="Search audit log"
          className="h-9 min-w-60 flex-1"
        />
        <div role="group" aria-label="Filter by type" className="flex flex-wrap gap-1.5">
          {(['all', 'hitl', 'context', 'drift', 'system'] as const).map((k) => (
            <button
              key={k}
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs transition-colors',
                kind === k ? 'border-accent/50 bg-accent/10 text-accent-strong' : 'border-line text-muted hover:text-ink',
              )}
            >
              {k === 'all' ? 'All' : KIND[k].label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={() => refetch()} what="the audit log" />
      ) : visible.length === 0 ? (
        <EmptyState icon={<ShieldCheck className="size-5" />} title="Nothing here yet" body="Decisions made in coding agents will appear here." />
      ) : (
        <ul className="space-y-2">
          {visible.map((r) => (
            <li key={`${r.projectId}-${r.id}`} className="rounded-lg border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={KIND[r.kind].tone}>{KIND[r.kind].label}</Badge>
                {r.kind === 'hitl' && (
                  <Badge tone={r.approved ? 'warn' : 'accent'}>
                    {r.approved ? (
                      <>
                        <ShieldAlert className="size-3" /> Overridden
                      </>
                    ) : (
                      <>
                        <Check className="size-3" /> Respected
                      </>
                    )}
                  </Badge>
                )}
                {r.constraintRef && <span className="font-mono text-[11px] text-ink">{r.constraintRef}</span>}
                <span className="ml-auto font-mono text-[10px] text-faint">{formatTime(r.at)}</span>
              </div>
              <p className="mt-2 text-[13px]">{r.request}</p>
              {r.note && <p className="mt-1 text-xs text-muted">{r.note}</p>}
              <p className="mt-2 font-mono text-[10px] text-faint">
                {r.projectName} · {r.agent}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
