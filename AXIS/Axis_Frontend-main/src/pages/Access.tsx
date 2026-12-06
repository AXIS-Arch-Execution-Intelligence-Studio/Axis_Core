import { KeyRound, Network, Plus, ShieldCheck, TriangleAlert } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { PageHeader, Spinner } from '../components/Layouts'
import { Badge, Button, Card, CopyButton, Dot, EmptyState, ErrorState, Field, Input, Modal } from '../components/ui'
import { useCreateKey, useKeys, useRevokeKey } from '../features/access/hooks'
import { MCP_ENDPOINT } from '../lib/config'
import { cn, timeAgo } from '../lib/util'
import type { ApiKey } from '../types'
import { toast } from '../ui'

const MAX_KEYS = 10

type Agent = 'claude' | 'cursor' | 'antigravity'

const AGENTS: { id: Agent; label: string; where: string }[] = [
  { id: 'claude', label: 'Claude Code', where: 'Run once in your terminal' },
  { id: 'cursor', label: 'Cursor', where: '.cursor/mcp.json' },
  { id: 'antigravity', label: 'Antigravity', where: 'mcp_config.json' },
]

function snippet(agent: Agent, key: string): string {
  if (agent === 'claude') return `claude mcp add --transport http axis ${MCP_ENDPOINT} \\\n  --header "Authorization: Bearer ${key}"`
  return JSON.stringify({ mcpServers: { axis: { url: MCP_ENDPOINT, headers: { Authorization: `Bearer ${key}` } } } }, null, 2)
}

const keyDisplay = (k: ApiKey) => (
  <span className="font-mono text-[11px]">
    <span className="text-faint">{k.prefix}</span>
    <span className="text-faint">{' ··············· '}</span>
    <span className="font-medium text-ink">{k.last4}</span>
  </span>
)

export function AccessPage() {
  const { pid = '' } = useParams()
  const { data: keys = [], isLoading, error, refetch } = useKeys(pid)
  const createKey = useCreateKey(pid)
  const revokeKey = useRevokeKey(pid)

  const [creating, setCreating] = useState(false)
  const [label, setLabel] = useState('')
  const [labelError, setLabelError] = useState<string | null>(null)
  const [fresh, setFresh] = useState<string | null>(null) // full secret, shown once
  const [toRevoke, setToRevoke] = useState<ApiKey | null>(null)
  const [agent, setAgent] = useState<Agent>('claude')

  if (isLoading) return <Spinner />
  if (error) return <div className="mx-auto max-w-4xl px-8 py-9"><ErrorState error={error} onRetry={() => refetch()} what="API keys" /></div>

  const active = keys.filter((k) => k.status === 'active').length
  const text = snippet(agent, fresh ?? '<YOUR_API_KEY>')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (label.trim().length < 3) return setLabelError('Name the key after the developer or tool (3+ characters).')
    try {
      const { secret } = await createKey.mutateAsync(label.trim())
      setFresh(secret)
      setCreating(false)
      setLabel('')
      setLabelError(null)
    } catch (err) {
      setLabelError((err as Error).message)
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-8 py-9">
      <PageHeader title="Developer Access & MCP" description="Give each developer a key, then connect their coding agent to A.X.I.S." />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          <h2 className="text-[17px] font-medium tracking-tight">Active Developer API Keys</h2>
          <Button onClick={() => setCreating(true)} disabled={active >= MAX_KEYS}>
            <Plus className="size-4" /> Generate Key
          </Button>
        </div>

        {keys.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState icon={<KeyRound className="size-5" />} title="No API keys yet" body="Generate a key for each developer to paste into their coding agent." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead>
                <tr className="border-y border-line bg-panel/40 font-mono text-[10px] uppercase tracking-wider text-faint">
                  {['Identifier', 'Key', 'Last used', 'Created', 'Action'].map((h) => (
                    <th key={h} scope="col" className={cn('px-5 py-3 font-medium', h === 'Action' && 'text-right')}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => {
                  const revoked = k.status === 'revoked'
                  return (
                    <tr key={k.id} className="border-b border-line/60 last:border-0 hover:bg-raised/40">
                      <td className="px-5 py-3.5">
                        <span className={cn('flex items-center gap-2 text-[13px]', revoked && 'text-faint line-through')}>
                          <Dot tone={revoked ? 'muted' : 'accent'} /> {k.label}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">{keyDisplay(k)}</td>
                      <td className="px-5 py-3.5 text-muted">{k.lastUsed ? timeAgo(k.lastUsed) : 'Never'}</td>
                      <td className="px-5 py-3.5 text-muted">{timeAgo(k.createdAt)}</td>
                      <td className="px-5 py-3.5 text-right">
                        {revoked ? (
                          <Badge tone="muted">Revoked</Badge>
                        ) : (
                          <button onClick={() => setToRevoke(k)} className="text-xs font-medium text-danger hover:underline">
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-line px-5 py-2.5 font-mono text-[10px] text-faint">
          {active} of {MAX_KEYS} keys active
        </p>
      </Card>

      <Card className="p-5">
        <h2 className="flex items-center gap-2 text-[17px] font-medium tracking-tight">
          <Network className="size-[18px] text-accent-strong" /> Model Context Protocol (MCP) Server
        </h2>

        <div className="mt-4 rounded border border-line bg-bg p-3">
          <div className="mb-2 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-faint">
            <span>Endpoint URL</span>
            <CopyButton text={MCP_ENDPOINT} />
          </div>
          <code className="block truncate font-mono text-[12px] text-accent-strong">{MCP_ENDPOINT}</code>
        </div>

        <div className="mt-3 rounded border border-line bg-bg">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
            <div role="tablist" aria-label="Coding agent" className="flex gap-1">
              {AGENTS.map((a) => (
                <button
                  key={a.id}
                  role="tab"
                  aria-selected={agent === a.id}
                  onClick={() => setAgent(a.id)}
                  className={cn('rounded px-2.5 py-1 text-xs transition-colors', agent === a.id ? 'bg-accent/10 text-accent-strong' : 'text-muted hover:text-ink')}
                >
                  {a.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] text-faint">{AGENTS.find((a) => a.id === agent)!.where}</span>
              <CopyButton text={text} />
            </div>
          </div>
          <pre className="overflow-x-auto p-4 font-mono text-[11px] leading-relaxed text-ink/90">{text}</pre>
        </div>
      </Card>

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Generate API key"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button type="submit" form="gen-key" disabled={createKey.isPending}>
              {createKey.isPending ? 'Generating…' : 'Generate'}
            </Button>
          </>
        }
      >
        <form id="gen-key" onSubmit={submit} noValidate>
          <Field label="Name" error={labelError} hint="e.g. “Ahmed — Claude Code” or “CI pipeline”.">
            {(id) => (
              <Input
                id={id}
                value={label}
                onChange={(e) => {
                  setLabel(e.target.value)
                  setLabelError(null)
                }}
                placeholder="Developer or tool"
              />
            )}
          </Field>
        </form>
      </Modal>

      <Modal
        open={!!fresh && !creating}
        onClose={() => setFresh(null)}
        title="Copy your new key"
        description="This is the only time the full key is shown."
        footer={<Button onClick={() => setFresh(null)}>Done</Button>}
      >
        <div className="rounded border border-accent/40 bg-accent/5 p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-accent-strong">
              <ShieldCheck className="size-3.5" /> Secret key
            </span>
            <CopyButton text={fresh ?? ''} />
          </div>
          <code className="block break-all font-mono text-xs text-ink">{fresh}</code>
        </div>
        <p className="mt-3 flex items-start gap-2 text-[11px] leading-relaxed text-muted">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" /> Only a hash is stored, so it can&apos;t be shown again.
        </p>
      </Modal>

      <Modal
        open={!!toRevoke}
        onClose={() => setToRevoke(null)}
        title="Revoke this key?"
        description={toRevoke ? `“${toRevoke.label}” will stop working immediately. Any agent still using it will see “Invalid or revoked API key”.` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setToRevoke(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={revokeKey.isPending}
              onClick={async () => {
                if (toRevoke) await revokeKey.mutateAsync(toRevoke.id)
                setToRevoke(null)
                toast('Key revoked.', 'info')
              }}
            >
              Revoke key
            </Button>
          </>
        }
      />
    </div>
  )
}
