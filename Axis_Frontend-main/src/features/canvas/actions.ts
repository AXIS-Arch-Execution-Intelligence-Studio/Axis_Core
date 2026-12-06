import type { Connection, Edge } from '@xyflow/react'
import { topoOrder, wouldCreateCycle } from '../../lib/graph'
import { uid } from '../../lib/util'
import type { NodeKind, StageNode, StructuralNode } from '../../types'
import { useStageDraft, useStructuralDraft } from './drafts'

/* ---------- structural ---------- */

const PRESETS: Record<NodeKind, StructuralNode['data']> = {
  frontend: { label: 'New Frontend', kind: 'frontend', props: [['Host', 'Vercel Edge'], ['Port', '443 / SSL']] },
  gateway: { label: 'New Gateway', kind: 'gateway', props: [['Routing', 'Envoy Mesh'], ['Rate Limit', '5k rps']] },
  service: { label: 'New Service', kind: 'service', props: [['Instances', '2 Replicas'], ['Thread Pool', '32 Worker']] },
  auth: { label: 'New Auth', kind: 'auth', props: [['Protocol', 'OAuth2 / OIDC'], ['Latency', '2.0 ms']] },
  database: { label: 'New Database', kind: 'database', props: [['Engine', 'PostgreSQL 16'], ['Replicas', '1']] },
}

/** A name that is not used yet ("New Service", "New Service 2", …) — names must be unique on save. */
const freeName = (base: string, taken: string[]) => {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()))
  let name = base
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`
  return name
}

export const structuralActions = {
  add(pid: string, kind: NodeKind, position: { x: number; y: number }): string {
    const id = uid('n')
    useStructuralDraft.getState().update(pid, (d) => ({
      ...d,
      nodes: [
        ...d.nodes.map((n) => ({ ...n, selected: false })),
        { id, type: 'structural', position, data: { ...PRESETS[kind], label: freeName(PRESETS[kind].label, d.nodes.map((n) => n.data.label)) }, selected: true },
      ],
    }))
    return id
  },
  update(pid: string, id: string, patch: Partial<StructuralNode['data']>) {
    useStructuralDraft.getState().update(pid, (d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)) }))
  },
  remove(pid: string, id: string) {
    useStructuralDraft.getState().update(pid, (d) => ({
      nodes: d.nodes.filter((n) => n.id !== id),
      edges: d.edges.filter((e) => e.source !== id && e.target !== id),
    }))
  },
  connect(pid: string, c: Connection) {
    if (!c.source || !c.target || c.source === c.target) return
    useStructuralDraft.getState().update(pid, (d) =>
      d.edges.some((e) => e.source === c.source && e.target === c.target)
        ? d
        : { ...d, edges: [...d.edges, { id: `e-${c.source}-${c.target}`, source: c.source!, target: c.target! }] },
    )
  },
}

/* ---------- developmental ---------- */

const STAGE_COLUMN = 340

/** Stages in the order they must ship (dependencies first). */
export const orderStages = (nodes: StageNode[], edges: Edge[]): StageNode[] => {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return topoOrder(nodes.map((n) => n.id), edges).map((id) => byId.get(id)!).filter(Boolean)
}

export const stageActions = {
  /** false when the link would create a cycle */
  connect(pid: string, c: Connection): boolean {
    const d = useStageDraft.getState().drafts[pid]
    if (!d || !c.source || !c.target) return false
    if (wouldCreateCycle(d.edges, c.source, c.target)) return false
    if (d.edges.some((e) => e.source === c.source && e.target === c.target)) return true
    useStageDraft.getState().update(pid, (cur) => ({ ...cur, edges: [...cur.edges, { id: `e-${c.source}-${c.target}`, source: c.source!, target: c.target! }] }))
    return true
  },
  add(pid: string, input: { title: string; description: string; dependsOn: string | null }) {
    const id = uid('s')
    useStageDraft.getState().update(pid, (d) => {
      const maxX = d.nodes.reduce((m, n) => Math.max(m, n.position.x), -STAGE_COLUMN)
      const node: StageNode = {
        id,
        type: 'stage',
        position: { x: maxX + STAGE_COLUMN, y: 60 },
        data: { title: input.title, description: input.description || 'No description.', status: 'Queued' },
      }
      return { nodes: [...d.nodes, node], edges: input.dependsOn ? [...d.edges, { id: `e-${input.dependsOn}-${id}`, source: input.dependsOn, target: id }] : d.edges }
    })
  },
  update(pid: string, id: string, patch: Partial<StageNode['data']>) {
    useStageDraft.getState().update(pid, (d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)) }))
  },
  remove(pid: string, id: string) {
    useStageDraft.getState().update(pid, (d) => ({
      nodes: d.nodes.filter((n) => n.id !== id),
      edges: d.edges.filter((e) => e.source !== id && e.target !== id),
    }))
  },
}
