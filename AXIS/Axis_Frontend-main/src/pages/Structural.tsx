import {
  Background,
  BackgroundVariant,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  Cpu,
  Database,
  History,
  Maximize2,
  Minus,
  Monitor,
  Network,
  Plus,
  Save,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  X,
  Waypoints,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Spinner } from '../components/Layouts'
import { Badge, Button, Dot, EmptyState, Eyebrow, IconButton, Input, Modal } from '../components/ui'
import { structuralActions } from '../features/canvas/actions'
import { canvasSignature, useStructuralDraft } from '../features/canvas/drafts'
import { useSaveStructural, useStructural } from '../features/canvas/hooks'
import { useRules } from '../features/knowledge/hooks'
import { isStructuralRule } from '../lib/constraints'
import { cn, timeAgo } from '../lib/util'
import type { NodeKind, StructuralDoc, StructuralNode } from '../types'
import { toast } from '../ui'

const KIND_ICON: Record<NodeKind, typeof Cpu> = {
  frontend: Monitor,
  gateway: Network,
  service: Cpu,
  auth: ShieldCheck,
  database: Database,
}

const KIND_LABEL: Record<NodeKind, string> = {
  frontend: 'Frontend',
  gateway: 'Gateway',
  service: 'Service',
  auth: 'Auth',
  database: 'Database',
}

function StructuralNodeView({ data, selected }: NodeProps<StructuralNode>) {
  const Icon = KIND_ICON[data.kind]
  return (
    <div
      className={cn(
        'min-w-[196px] rounded-md border bg-panel/95 px-3.5 py-3 shadow-lg backdrop-blur transition-colors',
        selected ? 'border-accent shadow-[0_0_0_3px_rgba(16,185,129,0.15)]' : 'border-line-strong/70 hover:border-faint',
      )}
    >
      <Handle type="target" position={Position.Left} />
      <div className="mb-2 flex items-center gap-2">
        <Icon className="size-4 text-accent-strong" />
        <span className="text-[13px] font-semibold tracking-tight">{data.label}</span>
      </div>
      <dl className="space-y-0.5 font-mono text-[10px]">
        {data.props.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4">
            <dt className="text-faint">{k}</dt>
            <dd className="text-muted">{v}</dd>
          </div>
        ))}
      </dl>
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

const nodeTypes = { structural: StructuralNodeView }

/* ---------- toolbar ---------- */

function CanvasToolbar({ onAdd }: { onAdd: (kind: NodeKind) => void }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const { zoom } = useViewport()
  const adders: { kind: NodeKind; icon: typeof Cpu }[] = [
    { kind: 'service', icon: Cpu },
    { kind: 'database', icon: Database },
    { kind: 'gateway', icon: Network },
  ]
  return (
    <div className="pointer-events-auto flex items-center gap-1 rounded-lg border border-line-strong/70 bg-panel/95 p-1 shadow-xl backdrop-blur">
      {adders.map(({ kind, icon: Icon }) => (
        <button
          key={kind}
          onClick={() => onAdd(kind)}
          className="flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs text-ink/90 transition-colors hover:bg-raised"
          title={`Add ${KIND_LABEL[kind]}`}
        >
          <Icon className="size-3.5 text-accent-strong" /> {KIND_LABEL[kind]}
        </button>
      ))}
      <span className="mx-1 h-5 w-px bg-line-strong/70" />
      <IconButton label="Zoom out" onClick={() => zoomOut({ duration: 150 })} className="size-7">
        <Minus className="size-3.5" />
      </IconButton>
      <span className="w-10 text-center font-mono text-[10px] text-muted">{Math.round(zoom * 100)}%</span>
      <IconButton label="Zoom in" onClick={() => zoomIn({ duration: 150 })} className="size-7">
        <Plus className="size-3.5" />
      </IconButton>
      <IconButton label="Fit view" onClick={() => fitView({ duration: 250, padding: 0.25 })} className="size-7">
        <Maximize2 className="size-3.5" />
      </IconButton>
    </div>
  )
}

/* ---------- inspector ---------- */

function Inspector({ pid, nodeId, onClose }: { pid: string; nodeId: string; onClose: () => void }) {
  const node = useStructuralDraft((s) => s.drafts[pid]?.nodes.find((n) => n.id === nodeId))
  const { update, remove } = structuralActions
  if (!node) return null

  return (
    <aside
      aria-label="Node inspector"
      className="animate-fade-up pointer-events-auto absolute right-4 top-16 z-10 w-72 rounded-lg border border-line-strong/70 bg-panel/95 shadow-2xl backdrop-blur"
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <Eyebrow>Component</Eyebrow>
        <IconButton label="Close inspector" onClick={onClose} className="-mr-2 size-6">
          <X className="size-3.5" />
        </IconButton>
      </div>
      <div className="space-y-3 p-4">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">Name</span>
          <Input
            value={node.data.label}
            onChange={(e) => update(pid, node.id, { label: e.target.value })}
            className="h-9"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">Type</span>
          <select
            value={node.data.kind}
            onChange={(e) => update(pid, node.id, { kind: e.target.value as NodeKind })}
            className="h-9 w-full rounded border border-line bg-bg px-2.5 text-[13px] focus:border-accent/70 focus:outline-none focus:ring-2 focus:ring-accent/20"
          >
            {(Object.keys(KIND_LABEL) as NodeKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        {node.data.props.map(([k, v], i) => (
          <label key={i} className="block space-y-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-faint">{k}</span>
            <Input
              value={v}
              onChange={(e) =>
                update(pid, node.id, {
                  props: node.data.props.map((p, j) => (j === i ? [p[0], e.target.value] : p)) as [string, string][],
                })
              }
              className="h-8 font-mono text-xs"
            />
          </label>
        ))}
        <Button
          variant="danger"
          size="sm"
          className="w-full"
          onClick={() => {
            remove(pid, node.id)
            onClose()
          }}
        >
          <Trash2 className="size-3.5" /> Remove
        </Button>
      </div>
    </aside>
  )
}

/* ---------- canvas ---------- */

function Canvas({ pid, server }: { pid: string; server: StructuralDoc }) {
  const draft = useStructuralDraft((s) => s.drafts[pid])
  const onNodes = useStructuralDraft((s) => s.onNodes)
  const onEdges = useStructuralDraft((s) => s.onEdges)
  const save = useSaveStructural(pid)
  const rules = useRules(pid).data ?? []
  const { screenToFlowPosition } = useReactFlow()

  const wrap = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [showConstraints, setShowConstraints] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

  const { nodes, edges } = draft
  const { version, history } = server
  const dirty = canvasSignature(draft) !== canvasSignature(server)
  // rules the backend generated from the last saved version of this canvas
  const preview = rules.filter((r) => isStructuralRule(r) && r.status === 'active')

  const add = (kind: NodeKind) => {
    const rect = wrap.current?.getBoundingClientRect()
    const center = screenToFlowPosition({
      x: rect ? rect.left + rect.width / 2 : 600,
      y: rect ? rect.top + rect.height / 2 : 300,
    })
    const base = { x: center.x - 98, y: center.y - 40 }
    const isFree = (p: { x: number; y: number }) => !nodes.some((n) => Math.abs(n.position.x - p.x) < 230 && Math.abs(n.position.y - p.y) < 120)
    // spiral outwards from the viewport centre until the spot is clear
    let pos = base
    for (let i = 1; i < 60 && !isFree(pos); i++) {
      const angle = i * 0.9
      pos = { x: base.x + Math.cos(angle) * (50 + i * 16), y: base.y + Math.sin(angle) * (40 + i * 12) }
    }
    setSelected(structuralActions.add(pid, kind, pos))
  }

  const onSave = () =>
    save.mutate(undefined, {
      onSuccess: (r) => toast(`Saved as v${r.version} — ${r.added} new rules, ${r.superseded} superseded.`),
      onError: (e) => toast(e.message, 'error'),
    })

  return (
    <div ref={wrap} className="relative h-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={(c) => onNodes(pid, c)}
        onEdgesChange={(c) => onEdges(pid, c)}
        onConnect={(c) => structuralActions.connect(pid, c)}
        onNodeClick={(_, n) => setSelected(n.id)}
        onPaneClick={() => setSelected(null)}
        deleteKeyCode={['Backspace', 'Delete']}
        fitView
        fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
        minZoom={0.2}
        maxZoom={1.8}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="#2a352f" />
        <MiniMap
          pannable
          zoomable
          className="!bottom-12 !right-4 !h-24 !w-40 !rounded-md !border !border-line-strong/60"
          nodeColor="#10b981"
          maskColor="rgba(10,15,13,0.7)"
          ariaLabel="Minimap"
        />
      </ReactFlow>

      {/* header strip */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-4 p-4">
        <div className="pointer-events-auto flex items-center gap-3">
          <h1 className="text-[15px] font-semibold tracking-tight">Structural Architecture</h1>
          <Badge tone={dirty ? 'warn' : 'accent'}>
            <Dot tone={dirty ? 'warn' : 'accent'} /> {dirty ? 'Unsaved' : 'Saved'}
          </Badge>
        </div>
        <div className="pointer-events-auto flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setShowConstraints(true)}>
            <ShieldAlert className="size-3.5" /> Rules ({preview.length})
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setShowHistory(true)}>
            <History className="size-3.5" /> v{version || 0}
          </Button>
          <Button size="sm" onClick={onSave} disabled={nodes.length === 0 || (!dirty && version > 0) || save.isPending}>
            <Save className="size-3.5" /> {save.isPending ? 'Saving…' : 'Save version'}
          </Button>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-14 flex justify-center">
        <CanvasToolbar onAdd={add} />
      </div>

      {nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center px-6">
          <div className="pointer-events-auto max-w-sm">
            <EmptyState
              icon={<Waypoints className="size-5" />}
              title="Design your system"
              body="Add components from the toolbar, link them, then save to generate rules."
              action={
                <Button size="sm" onClick={() => add('service')}>
                  <Plus className="size-3.5" /> Add first service
                </Button>
              }
            />
          </div>
        </div>
      )}

      {selected && <Inspector pid={pid} nodeId={selected} onClose={() => setSelected(null)} />}

      <div className="pointer-events-none absolute bottom-4 left-4 flex items-center gap-4 font-mono text-[10px] text-muted">
        <span>
          <span className="text-accent-strong">{nodes.length}</span> nodes
        </span>
        <span>
          <span className="text-accent-strong">{edges.length}</span> links
        </span>
      </div>

      <Modal
        open={showConstraints}
        onClose={() => setShowConstraints(false)}
        title="Rules from this canvas"
        description="Enforced on coding agents. Save the canvas to refresh them."
        width="max-w-xl"
        footer={<Button variant="secondary" onClick={() => setShowConstraints(false)}>Close</Button>}
      >
        {preview.length === 0 ? (
          <p className="text-xs text-muted">Save a canvas with a database or gateway to generate rules.</p>
        ) : (
          <ul className="space-y-2.5">
            {preview.map((c) => (
              <li key={c.id} className="rounded border border-line bg-panel p-3">
                <div className="mb-1 flex items-center gap-2">
                  <Badge tone={c.severity === 'high' ? 'danger' : 'warn'}>{c.severity}</Badge>
                  <span className="font-mono text-[10px] text-faint">{c.ref}</span>
                </div>
                <p className="text-[13px] font-medium">{c.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{c.body}</p>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <Modal
        open={showHistory}
        onClose={() => setShowHistory(false)}
        title="Version history"
        description="Every save creates a new version of the architecture."
        footer={<Button variant="secondary" onClick={() => setShowHistory(false)}>Close</Button>}
      >
        {history.length === 0 ? (
          <p className="text-xs text-muted">No versions yet. Save the canvas to create v1.</p>
        ) : (
          <ol className="space-y-3">
            {history.map((h) => (
              <li key={h.version} className="flex gap-3">
                <span className="mt-0.5 grid h-5 min-w-8 place-items-center rounded bg-accent/10 px-1.5 font-mono text-[10px] text-accent-strong">
                  v{h.version}
                </span>
                <div>
                  <p className="text-xs text-ink">{h.summary}</p>
                  <p className="font-mono text-[10px] text-faint">{timeAgo(h.at)}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Modal>
    </div>
  )
}

export function StructuralPage() {
  const { pid = '' } = useParams()
  const { data, isLoading, error } = useStructural(pid)
  const init = useStructuralDraft((s) => s.init)
  const draft = useStructuralDraft((s) => s.drafts[pid])

  useEffect(() => {
    if (data) init(pid, data)
  }, [data, pid, init])

  if (error) return <p role="alert" className="p-8 text-sm text-danger">Could not load the canvas: {(error as Error).message}</p>
  if (isLoading || !data || !draft) return <Spinner />
  return (
    <div className="h-full bg-bg">
      <ReactFlowProvider>
        <Canvas key={pid} pid={pid} server={data} />
      </ReactFlowProvider>
    </div>
  )
}
