import type { Edge } from '@xyflow/react'

/** True if adding `source -> target` would introduce a cycle (or a self-loop). */
export function wouldCreateCycle(edges: Edge[], source: string, target: string): boolean {
  if (source === target) return true
  const next = new Map<string, string[]>()
  for (const e of edges) next.set(e.source, [...(next.get(e.source) ?? []), e.target])

  const seen = new Set<string>()
  const stack = [target]
  while (stack.length) {
    const node = stack.pop()!
    if (node === source) return true
    if (seen.has(node)) continue
    seen.add(node)
    stack.push(...(next.get(node) ?? []))
  }
  return false
}

/** Topological ordering of node ids (Kahn). Stable for unconnected nodes. */
export function topoOrder(ids: string[], edges: Edge[]): string[] {
  const indeg = new Map(ids.map((id) => [id, 0]))
  for (const e of edges) indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1)
  const queue = ids.filter((id) => (indeg.get(id) ?? 0) === 0)
  const out: string[] = []
  while (queue.length) {
    const id = queue.shift()!
    out.push(id)
    for (const e of edges.filter((x) => x.source === id)) {
      indeg.set(e.target, (indeg.get(e.target) ?? 1) - 1)
      if (indeg.get(e.target) === 0) queue.push(e.target)
    }
  }
  return out
}
