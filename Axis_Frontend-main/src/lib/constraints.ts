import type { Edge } from '@xyflow/react'
import type { KnowledgeNode, StructuralNode } from '../types'

/** Rules generated from the structural canvas (the developmental canvas has its own, with a different label). */
export const isStructuralRule = (k: KnowledgeNode) => k.source.type === 'canvas' && k.source.label.startsWith('Structural canvas')

const canvasSource = (version: number) => ({
  type: 'canvas' as const,
  label: `Structural canvas v${version}`,
  detail: 'Generated from the architecture canvas',
})

/**
 * Mock of what the backend does on save: turn the structural canvas into constraints.
 *  - every database may only be reached from services it is wired to
 *  - if a gateway exists, nothing may bypass it
 * Ids are stable so a re-save only adds/supersedes what actually changed.
 */
export function constraintsFromCanvas(nodes: StructuralNode[], edges: Edge[], version: number): KnowledgeNode[] {
  const out: KnowledgeNode[] = []
  const now = new Date().toISOString()
  const byId = new Map(nodes.map((n) => [n.id, n]))

  for (const db of nodes.filter((n) => n.data.kind === 'database')) {
    const allowedIds = new Set(edges.filter((e) => e.target === db.id).map((e) => e.source))
    const allowed = [...allowedIds].map((id) => byId.get(id)?.data.label).filter(Boolean)
    const blocked = nodes.filter((n) => n.id !== db.id && n.data.kind !== 'database' && !allowedIds.has(n.id))
    if (!blocked.length) continue

    out.push({
      id: `cv-db-${db.id}`,
      ref: `CV-${db.data.label.replace(/\s+/g, '').slice(0, 6).toUpperCase()}`,
      kind: 'constraint',
      title: `Only ${allowed.join(', ') || 'declared services'} may access ${db.data.label}`,
      body: `${blocked.map((b) => b.data.label).join(', ')} must not connect to ${db.data.label} directly. Route data access through the permitted service.`,
      status: 'active',
      severity: 'high',
      source: canvasSource(version),
      createdAt: now,
    })
  }

  const gateway = nodes.find((n) => n.data.kind === 'gateway')
  if (gateway) {
    out.push({
      id: `cv-gw-${gateway.id}`,
      ref: 'CV-GATEWAY',
      kind: 'constraint',
      title: `Public traffic must enter through ${gateway.data.label}`,
      body: `No service may expose an endpoint that bypasses ${gateway.data.label}.`,
      status: 'active',
      severity: 'medium',
      source: canvasSource(version),
      createdAt: now,
    })
  }

  return out
}

/** Merge freshly generated canvas constraints into the existing knowledge list. */
export function mergeCanvasConstraints(
  existing: KnowledgeNode[],
  generated: KnowledgeNode[],
): { next: KnowledgeNode[]; added: number; superseded: number } {
  const genIds = new Set(generated.map((g) => g.id))
  const existingById = new Map(existing.map((k) => [k.id, k]))
  let added = 0
  let superseded = 0

  const next = existing.map((k) => {
    if (isStructuralRule(k) && k.status === 'active' && !genIds.has(k.id)) {
      superseded++
      return { ...k, status: 'superseded' as const }
    }
    return k
  })

  for (const g of generated) {
    const prev = existingById.get(g.id)
    if (!prev) {
      added++
      next.unshift(g)
    } else {
      const idx = next.findIndex((k) => k.id === g.id)
      next[idx] = { ...g, createdAt: prev.createdAt, status: 'active' }
    }
  }

  return { next, added, superseded }
}
