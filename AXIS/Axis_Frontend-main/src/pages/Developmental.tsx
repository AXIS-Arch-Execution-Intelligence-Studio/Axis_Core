import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  CircleAlert,
  LayoutTemplate,
  List,
  Maximize2,
  Minus,
  MoreVertical,
  Plus,
  Trash2,
  Workflow,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { Spinner } from '../components/Layouts'
import { Badge, Button, Dot, EmptyState, Eyebrow, Field, IconButton, Input, Menu, MenuItem, Modal, Textarea } from '../components/ui'
import { orderStages, stageActions } from '../features/canvas/actions'
import { canvasSignature, useStageDraft } from '../features/canvas/drafts'
import { useDev, useSaveDev } from '../features/canvas/hooks'
import { cn } from '../lib/util'
import type { DevDoc, StageNode, StageStatus } from '../types'
import { toast } from '../ui'

const STAGE_STATUSES: StageStatus[] = ['Deployed', 'Validated', 'In Progress', 'Queued']

const STATUS_TONE: Record<StageStatus, 'accent' | 'info' | 'warn' | 'muted'> = {
  Deployed: 'accent',
  Validated: 'info',
  'In Progress': 'warn',
  Queued: 'muted',
}

function StageView({ id, data, selected }: NodeProps<StageNode>) {
  const { pid = '' } = useParams()
  const d = useStageDraft((s) => s.drafts[pid])
  const number = d ? orderStages(d.nodes, d.edges).findIndex((n) => n.id === id) + 1 : 0
  const current = data.status === 'In Progress'

  return (
    <div
      className={cn(
        'w-[272px] rounded-md border bg-panel/95 p-4 shadow-lg backdrop-blur transition-colors',
        selected
          ? 'border-accent shadow-[0_0_0_3px_rgba(16,185,129,0.15)]'
          : current
            ? 'border-warn/50'
            : 'border-line-strong/70 hover:border-faint',
      )}
    >
      <Handle type="target" position={Position.Left} />
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 whitespace-nowrap font-mono text-[10px] uppercase tracking-wider text-faint">
          <Dot tone={STATUS_TONE[data.status]} pulse={current} />
          Stage {String(number).padStart(2, '0')}
          {current && <span className="text-warn">• Current</span>}
        </span>
        <Badge tone={STATUS_TONE[data.status]} className="whitespace-nowrap">
          {data.status}
        </Badge>
      </div>
      <h3 className="text-[15px] font-semibold tracking-tight">{data.title}</h3>
      <p className="mt-1 line-clamp-3 text-[11px] leading-relaxed text-muted">{data.description}</p>
      {(data.target || data.release) && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded bg-bg/60 px-2.5 py-1.5 font-mono text-[10px]">
          <span className="truncate text-faint">{data.target}</span>
          <span className="shrink-0 text-muted">{data.release}</span>
        </div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

const nodeTypes = { stage: StageView }

/* ---------- inspector ---------- */

function StageInspector({ pid, id, onClose }: { pid: string; id: string; onClose: () => void }) {
  const stage = useStageDraft((s) => s.drafts[pid]?.nodes.find((n) => n.id === id))
  const { update, remove } = stageActions
  if (!stage) return null
  return (
    <aside
      aria-label="Stage inspector"
      className="animate-fade-up absolute right-4 top-4 z-10 w-72 rounded-lg border border-line-strong/70 bg-panel/95 shadow-2xl backdrop-blur"
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <Eyebrow>Stage</Eyebrow>
        <IconButton label="Close inspector" onClick={onClose} className="-mr-2 size-6">
          <X className="size-3.5" />
        </IconButton>
      </div>
      <div className="space-y-3 p-4">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">Title</span>
          <Input value={stage.data.title} onChange={(e) => update(pid, id, { title: e.target.value })} className="h-9" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">Status</span>
          <select
            value={stage.data.status}
            onChange={(e) => update(pid, id, { status: e.target.value as StageStatus })}
            className="h-9 w-full rounded border border-line bg-bg px-2.5 text-[13px] focus:border-accent/70 focus:outline-none focus:ring-2 focus:ring-accent/20"
          >
            {STAGE_STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">Description</span>
          <Textarea
            value={stage.data.description}
            onChange={(e) => update(pid, id, { description: e.target.value })}
            className="min-h-20 text-xs"
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-faint">Target</span>
            <Input value={stage.data.target ?? ''} onChange={(e) => update(pid, id, { target: e.target.value })} placeholder="Optional" className="h-8 text-xs" />
          </label>
          <label className="block space-y-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-faint">Release</span>
            <Input value={stage.data.release ?? ''} onChange={(e) => update(pid, id, { release: e.target.value })} placeholder="Optional" className="h-8 font-mono text-xs" />
          </label>
        </div>
        <Button
          variant="danger"
          size="sm"
          className="w-full"
          onClick={() => {
            remove(pid, id)
            onClose()
          }}
        >
          <Trash2 className="size-3.5" /> Remove stage
        </Button>
      </div>
    </aside>
  )
}

/* ---------- canvas ---------- */

const CYCLE_MESSAGE = 'The development order cannot contain a cycle.'

function Canvas({ pid, server }: { pid: string; server: DevDoc }) {
  const draft = useStageDraft((s) => s.drafts[pid])
  const onNodes = useStageDraft((s) => s.onNodes)
  const onEdges = useStageDraft((s) => s.onEdges)
  const save = useSaveDev(pid)
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const { zoom } = useViewport()

  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<'canvas' | 'timeline'>('canvas')
  const [adding, setAdding] = useState(false)

  const ordered = useMemo(() => orderStages(draft.nodes, draft.edges), [draft])
  const dirty = canvasSignature(draft) !== canvasSignature(server)

  const onSave = () =>
    save.mutate(undefined, {
      onSuccess: () => {
        setError(null)
        toast('Development flow saved.')
      },
      onError: (e) => setError(e.message),
    })

  const autoArrange = () => {
    // depth = longest path from any root
    const depth = new Map<string, number>()
    for (const n of ordered) {
      const parents = draft.edges.filter((e) => e.target === n.id).map((e) => depth.get(e.source) ?? 0)
      depth.set(n.id, parents.length ? Math.max(...parents) + 1 : 0)
    }
    const perLevel = new Map<number, number>()
    const changes: NodeChange[] = ordered.map((n) => {
      const level = depth.get(n.id) ?? 0
      const row = perLevel.get(level) ?? 0
      perLevel.set(level, row + 1)
      return { id: n.id, type: 'position', position: { x: level * 340, y: 60 + row * 190 } }
    })
    onNodes(pid, changes)
    setTimeout(() => fitView({ duration: 300, padding: 0.3 }), 50)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b border-line bg-bg px-6 py-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="text-[28px] font-medium leading-tight tracking-tight">Developmental Architecture</h1>
          <div className="flex items-center gap-2">
            <div role="group" aria-label="View" className="flex rounded border border-line bg-panel p-0.5 text-xs">
              {(
                [
                  ['canvas', LayoutTemplate, 'Canvas'],
                  ['timeline', List, 'Timeline'],
                ] as const
              ).map(([v, Icon, label]) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  aria-pressed={view === v}
                  className={cn(
                    'flex items-center gap-1.5 rounded px-2.5 py-1.5 transition-colors',
                    view === v ? 'bg-raised text-ink' : 'text-muted hover:text-ink',
                  )}
                >
                  <Icon className="size-3.5" /> {label}
                </button>
              ))}
            </div>
            <Button variant="secondary" onClick={() => setAdding(true)}>
              <Plus className="size-3.5" /> Add stage
            </Button>
            <Button onClick={onSave} disabled={!dirty || save.isPending}>
              {save.isPending ? 'Saving…' : dirty ? 'Save' : 'Saved'}
            </Button>
            <Menu
              trigger={({ toggle }) => (
                <IconButton label="More actions" onClick={toggle} className="border border-line">
                  <MoreVertical className="size-4" />
                </IconButton>
              )}
            >
              {(close) => (
                <MenuItem
                  onClick={() => {
                    close()
                    setView('canvas')
                    autoArrange()
                  }}
                >
                  Auto-arrange stages
                </MenuItem>
              )}
            </Menu>
          </div>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        {ordered.length === 0 ? (
          <div className="grid h-full place-items-center px-6">
            <div className="max-w-sm">
              <EmptyState
                icon={<Workflow className="size-5" />}
                title="No stages yet"
                body="Add the stages of your project and link them in the order they must ship."
                action={
                  <Button size="sm" onClick={() => setAdding(true)}>
                    <Plus className="size-3.5" /> Add first stage
                  </Button>
                }
              />
            </div>
          </div>
        ) : view === 'canvas' ? (
          <>
            <ReactFlow
              nodes={draft.nodes}
              edges={draft.edges}
              nodeTypes={nodeTypes}
              onNodesChange={(c) => onNodes(pid, c)}
              onEdgesChange={(c) => onEdges(pid, c)}
              onConnect={(c) => setError(stageActions.connect(pid, c) ? null : CYCLE_MESSAGE)}
              onNodeClick={(_, n) => setSelected(n.id)}
              onPaneClick={() => setSelected(null)}
              deleteKeyCode={['Backspace', 'Delete']}
              fitView
              fitViewOptions={{ padding: 0.35, maxZoom: 1 }}
              minZoom={0.3}
              maxZoom={1.6}
              proOptions={{ hideAttribution: true }}
              defaultEdgeOptions={{ type: 'smoothstep' }}
              colorMode="dark"
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="#2a352f" />
            </ReactFlow>

            <div className="absolute right-4 top-4 flex items-center gap-1 rounded-lg border border-line-strong/70 bg-panel/95 p-1 shadow-lg">
              <IconButton label="Zoom out" onClick={() => zoomOut({ duration: 150 })} className="size-7">
                <Minus className="size-3.5" />
              </IconButton>
              <span className="w-10 text-center font-mono text-[10px] text-muted">{Math.round(zoom * 100)}%</span>
              <IconButton label="Zoom in" onClick={() => zoomIn({ duration: 150 })} className="size-7">
                <Plus className="size-3.5" />
              </IconButton>
              <IconButton label="Fit view" onClick={() => fitView({ duration: 250, padding: 0.35 })} className="size-7">
                <Maximize2 className="size-3.5" />
              </IconButton>
            </div>

            {selected && <StageInspector pid={pid} id={selected} onClose={() => setSelected(null)} />}
          </>
        ) : (
          <ol className="mx-auto max-w-3xl space-y-3 overflow-auto p-6">
            {ordered.map((s, i) => {
              const deps = draft.edges
                .filter((e) => e.target === s.id)
                .map((e) => draft.nodes.find((n) => n.id === e.source)?.data.title)
                .filter(Boolean)
              return (
                <li key={s.id} className="flex gap-4 rounded-lg border border-line bg-surface p-4">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full border border-line-strong font-mono text-xs text-muted">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold">{s.data.title}</h3>
                      <Badge tone={STATUS_TONE[s.data.status]}>{s.data.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{s.data.description}</p>
                    <p className="mt-2 font-mono text-[10px] text-faint">
                      {deps.length ? `Depends on: ${deps.join(', ')}` : 'No dependencies — can start immediately'}
                    </p>
                  </div>
                  <select
                    aria-label={`Status of ${s.data.title}`}
                    value={s.data.status}
                    onChange={(e) => stageActions.update(pid, s.id, { status: e.target.value as StageStatus })}
                    className="h-8 self-start rounded border border-line bg-bg px-2 text-xs focus:border-accent/70 focus:outline-none"
                  >
                    {STAGE_STATUSES.map((st) => (
                      <option key={st}>{st}</option>
                    ))}
                  </select>
                </li>
              )
            })}
          </ol>
        )}

        {error && (
          <div
            role="alert"
            className="animate-fade-up absolute bottom-4 right-4 flex items-center gap-3 rounded-md border border-danger/40 bg-panel px-3.5 py-2.5 text-xs shadow-xl"
          >
            <CircleAlert className="size-4 shrink-0 text-danger" />
            <span>
              <b className="font-medium">Error:</b> {error}
            </span>
            <button onClick={() => setError(null)} aria-label="Dismiss error" className="text-faint hover:text-ink">
              <X className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      <AddStageModal pid={pid} open={adding} onClose={() => setAdding(false)} stages={ordered} />
    </div>
  )
}

function AddStageModal({
  pid,
  open,
  onClose,
  stages,
}: {
  pid: string
  open: boolean
  onClose: () => void
  stages: StageNode[]
}) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [dependsOn, setDependsOn] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (title.trim().length < 3) return setError('Give the stage a title (3+ characters).')
    stageActions.add(pid, { title: title.trim(), description: description.trim(), dependsOn: dependsOn || null })
    toast(`Stage “${title.trim()}” added. Save to keep it.`, 'info')
    setTitle('')
    setDescription('')
    setDependsOn('')
    setError(null)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add stage"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-stage">
            Add stage
          </Button>
        </>
      }
    >
      <form id="add-stage" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Title" error={error}>
          {(id) => (
            <Input
              id={id}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                setError(null)
              }}
              placeholder="e.g. Observability Mesh"
            />
          )}
        </Field>
        <Field label="Description">
          {(id) => <Textarea id={id} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What ships in this stage?" />}
        </Field>
        <Field label="Depends on" hint="Blocked until the selected stage ships.">
          {(id) => (
            <select
              id={id}
              value={dependsOn}
              onChange={(e) => setDependsOn(e.target.value)}
              className="h-10 w-full rounded border border-line bg-bg px-3 text-[13px] focus:border-accent/70 focus:outline-none focus:ring-2 focus:ring-accent/20"
            >
              <option value="">No dependency</option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.data.title}
                </option>
              ))}
            </select>
          )}
        </Field>
      </form>
    </Modal>
  )
}

export function DevelopmentalPage() {
  const { pid = '' } = useParams()
  const { data, isLoading, error } = useDev(pid)
  const init = useStageDraft((s) => s.init)
  const draft = useStageDraft((s) => s.drafts[pid])

  useEffect(() => {
    if (data) init(pid, data)
  }, [data, pid, init])

  if (error) return <p role="alert" className="p-8 text-sm text-danger">Could not load the stages: {(error as Error).message}</p>
  if (isLoading || !data || !draft) return <Spinner />
  return (
    <div className="h-full bg-bg">
      <ReactFlowProvider>
        <Canvas key={pid} pid={pid} server={data} />
      </ReactFlowProvider>
    </div>
  )
}
