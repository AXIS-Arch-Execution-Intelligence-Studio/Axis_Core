import { applyEdgeChanges, applyNodeChanges, type Edge, type EdgeChange, type Node, type NodeChange } from '@xyflow/react'
import { create } from 'zustand'
import type { StageNode, StructuralNode } from '../../types'

/**
 * A canvas the user is editing but has not saved. The server copy lives in TanStack Query;
 * this is only the working copy, kept in memory so unsaved edits survive switching tabs.
 */
export interface Draft<N extends Node> {
  nodes: N[]
  edges: Edge[]
}

interface DraftStore<N extends Node> {
  drafts: Record<string, Draft<N>>
  /** adopt the server copy when there is no draft yet */
  init: (pid: string, server: Draft<N>) => void
  /** replace the draft with the server copy (after a save or discard) */
  reset: (pid: string, server: Draft<N>) => void
  update: (pid: string, fn: (d: Draft<N>) => Draft<N>) => void
  onNodes: (pid: string, changes: NodeChange[]) => void
  onEdges: (pid: string, changes: EdgeChange[]) => void
  discard: (pid: string) => void
}

function makeStore<N extends Node>() {
  return create<DraftStore<N>>()((set, get) => {
    const patch = (pid: string, fn: (d: Draft<N>) => Draft<N>) => {
      const cur = get().drafts[pid]
      if (cur) set((s) => ({ drafts: { ...s.drafts, [pid]: fn(cur) } }))
    }
    return {
      drafts: {},
      init: (pid, server) => {
        if (!get().drafts[pid]) set((s) => ({ drafts: { ...s.drafts, [pid]: structuredClone(server) } }))
      },
      reset: (pid, server) => set((s) => ({ drafts: { ...s.drafts, [pid]: structuredClone(server) } })),
      update: patch,
      onNodes: (pid, changes) => patch(pid, (d) => ({ ...d, nodes: applyNodeChanges(changes, d.nodes) as N[] })),
      onEdges: (pid, changes) => patch(pid, (d) => ({ ...d, edges: applyEdgeChanges(changes, d.edges) })),
      discard: (pid) =>
        set((s) => {
          const { [pid]: _gone, ...rest } = s.drafts
          return { drafts: rest }
        }),
    }
  })
}

export const useStructuralDraft = makeStore<StructuralNode>()
export const useStageDraft = makeStore<StageNode>()

/** What counts as "changed": node content, positions and links — not selection or measured size. */
export const canvasSignature = (d: { nodes: Node[]; edges: Edge[] }) =>
  JSON.stringify([
    d.nodes.map((n) => [n.id, n.data, Math.round(n.position.x), Math.round(n.position.y)]),
    d.edges.map((e) => [e.source, e.target]),
  ])
