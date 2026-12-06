import { CloudUpload, FileText, Link2, Loader2, MoreVertical, Search, Trash2, Waypoints, Eye } from 'lucide-react'
import { useMemo, useRef, useState, type DragEvent } from 'react'
import { useParams } from 'react-router-dom'
import { PageHeader, Spinner } from '../components/Layouts'
import { SourceIcon } from '../components/providers'
import { Badge, Button, Card, EmptyState, ErrorState, Input, Menu, MenuItem, Modal } from '../components/ui'
import { cn, formatDate } from '../lib/util'
import { useDocs, useRemoveDoc, useRules, useUploadDoc } from '../features/knowledge/hooks'
import { toast } from '../ui'
import type { DocStatus, KnowledgeNode } from '../types'

const ACCEPT = ['pdf', 'docx', 'md']
const MAX_BYTES = 50 * 1024 * 1024

const STATUS_TONE: Record<DocStatus, 'accent' | 'warn' | 'danger'> = { Indexed: 'accent', Processing: 'warn', Failed: 'danger' }
const KIND_TONE = { constraint: 'danger', decision: 'info', requirement: 'accent' } as const
const SEV_TONE = { high: 'danger', medium: 'warn', low: 'muted' } as const

/* ---------- documents tab ---------- */

function Dropzone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  const drop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    onFiles([...e.dataTransfer.files])
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={cn(
        'flex flex-col items-center rounded-lg border px-6 py-10 text-center transition-colors',
        over ? 'border-dashed border-accent bg-accent/10' : 'border-line bg-surface',
      )}
    >
      <span className="mb-4 grid size-12 place-items-center rounded-lg bg-raised text-accent-strong">
        <CloudUpload className="size-6" />
      </span>
      <p className="text-[14px]">
        Drop SRS documents here or{' '}
        <button onClick={() => input.current?.click()} className="font-medium text-accent-strong underline underline-offset-2">
          browse files
        </button>
      </p>
      <p className="mt-1.5 text-xs text-muted">Supports PDF, DOCX and Markdown up to 50 MB.</p>
      <div className="mt-3 flex gap-1.5">
        {['.PDF', '.DOCX', '.MD'].map((t) => (
          <span key={t} className="rounded border border-line-strong/70 bg-raised px-1.5 py-0.5 font-mono text-[10px] text-muted">
            {t}
          </span>
        ))}
      </div>
      <input
        ref={input}
        type="file"
        multiple
        accept=".pdf,.docx,.md"
        className="sr-only"
        aria-label="Upload documents"
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
    </div>
  )
}

function DocumentsTab({ pid, onViewRules }: { pid: string; onViewRules: (docName: string) => void }) {
  const { data: docs = [], isLoading, error, refetch } = useDocs(pid)
  const upload = useUploadDoc(pid)
  const removeDoc = useRemoveDoc(pid)
  const [query, setQuery] = useState('')
  const [type, setType] = useState<'all' | 'pdf' | 'docx' | 'md'>('all')
  const [sort, setSort] = useState<'recent' | 'name'>('recent')

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return docs
      .filter((d) => (type === 'all' || d.name.toLowerCase().endsWith(`.${type}`)) && (!q || d.name.toLowerCase().includes(q)))
      .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b.uploadedAt.localeCompare(a.uploadedAt)))
  }, [docs, query, type, sort])

  const ingest = (files: File[]) => {
    for (const f of files) {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
      if (!ACCEPT.includes(ext)) {
        toast('Only PDF, DOCX and MD files are supported.', 'error')
        continue
      }
      if (f.size > MAX_BYTES) {
        toast('The document exceeds the maximum allowed size.', 'error')
        continue
      }
      upload.mutate(f, {
        onSuccess: () => toast(`${f.name} uploaded — extracting rules…`, 'info'),
        onError: (e) => toast(e.message, 'error'),
      })
    }
  }

  return (
    <div className="space-y-5">
      <Dropzone onFiles={ingest} />

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={() => refetch()} what="documents" />
      ) : docs.length === 0 ? (
        <EmptyState icon={<FileText className="size-5" />} title="No documents yet" body="Upload an SRS or design document and A.X.I.S. extracts its rules." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-60 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search documents" aria-label="Search documents" className="h-9 pl-9" />
            </div>
            <select
              aria-label="Filter by type"
              value={type}
              onChange={(e) => setType(e.target.value as typeof type)}
              className="h-9 rounded border border-line bg-panel px-2.5 text-xs focus:border-accent/70 focus:outline-none"
            >
              <option value="all">All Types</option>
              <option value="pdf">PDF</option>
              <option value="docx">DOCX</option>
              <option value="md">Markdown</option>
            </select>
            <select
              aria-label="Sort documents"
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              className="h-9 rounded border border-line bg-panel px-2.5 text-xs focus:border-accent/70 focus:outline-none"
            >
              <option value="recent">Recent First</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead>
                <tr className="border-b border-line font-mono text-[10px] uppercase tracking-wider text-faint">
                  {['Document Name', 'Date Uploaded', 'Rules', 'Status', 'Action'].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-medium">
                      {h || <span className="sr-only">Actions</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} className="border-b border-line/60 last:border-0 hover:bg-raised/40">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="grid size-8 place-items-center rounded border border-line-strong/60 bg-panel text-accent-strong">
                          <FileText className="size-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-ink">{d.name}</p>
                          <p className="font-mono text-[10px] text-faint">{d.sizeLabel}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-muted">{formatDate(d.uploadedAt)}</td>
                    <td className="px-4 py-3 tabular-nums text-muted">{d.status === 'Indexed' ? d.extracted : '—'}</td>
                    <td className="px-4 py-3">
                      <Badge tone={STATUS_TONE[d.status]}>
                        {d.status === 'Processing' && <Loader2 className="size-3 animate-spin" />}
                        {d.status}
                      </Badge>
                    </td>
                    <td className="px-2 py-3 text-right">
                      <Menu
                        trigger={({ toggle }) => (
                          <button
                            onClick={toggle}
                            aria-label={`Actions for ${d.name}`}
                            className="grid size-7 place-items-center rounded text-muted hover:bg-raised hover:text-ink"
                          >
                            <MoreVertical className="size-3.5" />
                          </button>
                        )}
                      >
                        {(close) => (
                          <>
                            <MenuItem
                              icon={<Eye className="size-3.5" />}
                              onClick={() => {
                                close()
                                onViewRules(d.name)
                              }}
                            >
                              View rules
                            </MenuItem>
                            <MenuItem
                              danger
                              icon={<Trash2 className="size-3.5" />}
                              onClick={() => {
                                close()
                                removeDoc.mutate(d.id, { onSuccess: () => toast(`${d.name} removed with its rules.`, 'info') })
                              }}
                            >
                              Delete
                            </MenuItem>
                          </>
                        )}
                      </Menu>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-muted">
                      No documents match your search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <p className="border-t border-line px-4 py-2.5 font-mono text-[10px] text-faint">
              Showing {rows.length} of {docs.length} documents
            </p>
          </Card>
        </>
      )}
    </div>
  )
}

/* ---------- rules tab ---------- */

function TraceModal({ node, all, onClose }: { node: KnowledgeNode | null; all: KnowledgeNode[]; onClose: () => void }) {
  if (!node) return null
  const older = node.supersedes ? all.find((k) => k.id === node.supersedes) : undefined
  const newer = all.find((k) => k.supersedes === node.id)

  return (
    <Modal
      open
      onClose={onClose}
      title={node.ref}
      description="Where this rule came from."
      width="max-w-lg"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="text-sm font-medium">{node.title}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">{node.body}</p>
        </div>
        <div className="rounded border border-line bg-panel p-3">
          <div className="flex items-center gap-2 text-xs">
            <SourceIcon type={node.source.type} className="size-3.5 text-accent-strong" />
            <span className="font-medium">{node.source.label}</span>
          </div>
          <p className="mt-1 font-mono text-[10px] text-faint">{node.source.detail}</p>
        </div>
        {(older || newer) && (
          <ul className="space-y-1.5 text-xs">
            {older && (
              <li className="flex items-center gap-2 text-muted">
                <Link2 className="size-3.5" /> Supersedes <span className="font-mono text-ink">{older.ref}</span> — {older.title}
              </li>
            )}
            {newer && (
              <li className="flex items-center gap-2 text-muted">
                <Link2 className="size-3.5" /> Superseded by <span className="font-mono text-ink">{newer.ref}</span> — {newer.title}
              </li>
            )}
          </ul>
        )}
      </div>
    </Modal>
  )
}

function RulesTab({ pid, sourceFilter, clearSource }: { pid: string; sourceFilter: string | null; clearSource: () => void }) {
  const { data: knowledge = [], isLoading, error, refetch } = useRules(pid)
  const [status, setStatus] = useState<'active' | 'superseded' | 'all'>('active')
  const [open, setOpen] = useState<KnowledgeNode | null>(null)

  const rows = knowledge.filter((k) => (status === 'all' || k.status === status) && (!sourceFilter || k.source.label === sourceFilter))

  const chip = (active: boolean) =>
    cn('rounded-full border px-3 py-1 text-xs transition-colors', active ? 'border-accent/50 bg-accent/10 text-accent-strong' : 'border-line text-muted hover:text-ink')

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(['active', 'superseded', 'all'] as const).map((s) => (
          <button key={s} onClick={() => setStatus(s)} aria-pressed={status === s} className={chip(status === s)}>
            {s[0].toUpperCase() + s.slice(1)}
          </button>
        ))}
        {sourceFilter && (
          <button onClick={clearSource} className="ml-2 rounded-full border border-info/40 bg-info/10 px-3 py-1 text-xs text-info">
            {sourceFilter} ✕
          </button>
        )}
      </div>

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={() => refetch()} what="rules" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Waypoints className="size-5" />}
          title="No rules yet"
          body="Upload documents, connect Slack or GitHub, or save the structural canvas to build the graph."
        />
      ) : (
        <ul className="space-y-2.5">
          {rows.map((k) => {
            const superseded = k.status === 'superseded'
            return (
              <li key={k.id} className={cn('rounded-lg border border-line bg-surface p-4 transition-colors hover:border-line-strong', superseded && 'opacity-60')}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] text-ink">{k.ref}</span>
                  <Badge tone={KIND_TONE[k.kind]}>{k.kind}</Badge>
                  <Badge tone={SEV_TONE[k.severity]}>{k.severity}</Badge>
                  {superseded && <Badge tone="muted">Superseded</Badge>}
                </div>
                <p className={cn('mt-2 text-[14px] font-medium', superseded && 'line-through decoration-faint')}>{k.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{k.body}</p>
                <button
                  onClick={() => setOpen(k)}
                  className="mt-3 inline-flex items-center gap-2 rounded border border-line bg-panel px-2.5 py-1.5 text-[11px] text-muted transition-colors hover:border-accent/50 hover:text-ink"
                >
                  <SourceIcon type={k.source.type} className="size-3.5 text-accent-strong" />
                  <span className="font-medium text-ink/90">{k.source.label}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <TraceModal node={open} all={knowledge} onClose={() => setOpen(null)} />
    </div>
  )
}

export function KnowledgePage() {
  const { pid = '' } = useParams()
  const docs = useDocs(pid).data ?? []
  const rules = useRules(pid).data ?? []
  const [tab, setTab] = useState<'docs' | 'rules'>('docs')
  const [sourceFilter, setSourceFilter] = useState<string | null>(null)

  const active = rules.filter((k) => k.status === 'active').length

  return (
    <div className="mx-auto max-w-5xl px-8 py-9">
      <PageHeader title="Knowledge Hub" description="Documents you upload and decisions found in Slack and GitHub become the rules your coding agents follow." />

      <div role="tablist" aria-label="Knowledge views" className="mb-6 flex gap-1 border-b border-line">
        {(
          [
            ['docs', 'Documents', docs.length],
            ['rules', 'Rules', active],
          ] as const
        ).map(([id, label, count]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              '-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-[13px] transition-colors',
              tab === id ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {label}
            <span className="rounded bg-raised px-1.5 font-mono text-[10px] text-muted">{count}</span>
          </button>
        ))}
      </div>

      {tab === 'docs' ? (
        <DocumentsTab
          pid={pid}
          onViewRules={(name) => {
            setSourceFilter(name)
            setTab('rules')
          }}
        />
      ) : (
        <RulesTab pid={pid} sourceFilter={sourceFilter} clearSource={() => setSourceFilter(null)} />
      )}
    </div>
  )
}
