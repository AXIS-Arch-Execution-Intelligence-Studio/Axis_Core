import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { Platform } from '../../types'
import type { UnifiedEvidence } from '../../lib/unified/schema'

/** One item as it came back from Slack / GitHub, already converted to the unified shape. */
export interface FetchedItem {
  evidence: UnifiedEvidence
  /** the channel / repository it was pulled from */
  source: string
  fetchedAt: string
}

const CAP = 300 // per project and provider

export const fetchedKey = (pid: string, provider: Platform) => `${pid}:${provider}`

interface FetchedState {
  items: Record<string, FetchedItem[]>
  add: (pid: string, provider: Platform, source: string, evidence: UnifiedEvidence[]) => void
  clear: (pid: string, provider: Platform) => void
  clearAll: () => void
}

/**
 * What the connectors pulled, newest first, so you can see exactly what data is coming in.
 * Kept in sessionStorage only (gone when the tab closes, and cleared on sign-out) because it holds message text.
 */
export const useFetchedLog = create<FetchedState>()(
  persist(
    (set) => ({
      items: {},
      add: (pid, provider, source, evidence) =>
        set((s) => {
          if (evidence.length === 0) return s
          const key = fetchedKey(pid, provider)
          const fetchedAt = new Date().toISOString()
          const fresh = evidence.map((e) => ({ evidence: e, source, fetchedAt }))
          const ids = new Set(evidence.map((e) => e.externalId))
          const kept = (s.items[key] ?? []).filter((x) => !ids.has(x.evidence.externalId)) // a re-sent item replaces its old copy
          return { items: { ...s.items, [key]: [...fresh.reverse(), ...kept].slice(0, CAP) } }
        }),
      clear: (pid, provider) =>
        set((s) => {
          const { [fetchedKey(pid, provider)]: _gone, ...rest } = s.items
          return { items: rest }
        }),
      clearAll: () => set({ items: {} }),
    }),
    { name: 'axis-fetched-log', storage: createJSONStorage(() => sessionStorage) },
  ),
)
