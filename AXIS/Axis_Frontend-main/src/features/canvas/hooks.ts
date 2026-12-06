import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { keys } from '../../lib/queryClient'
import type { DevDoc, StructuralDoc } from '../../types'
import { useStageDraft, useStructuralDraft } from './drafts'

export const useStructural = (pid: string) => useQuery({ queryKey: keys.structural(pid), queryFn: () => api.structural.get(pid) })
export const useDev = (pid: string) => useQuery({ queryKey: keys.dev(pid), queryFn: () => api.dev.get(pid) })

/** Saves the current draft; on success the draft is re-based on what the server now holds. */
export function useSaveStructural(pid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => {
      const d = useStructuralDraft.getState().drafts[pid]
      return api.structural.save(pid, { nodes: d.nodes, edges: d.edges })
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.structural(pid) }),
        qc.invalidateQueries({ queryKey: keys.rules(pid) }),
        qc.invalidateQueries({ queryKey: keys.audit }),
        qc.invalidateQueries({ queryKey: keys.projects }),
      ])
      const fresh = qc.getQueryData<StructuralDoc>(keys.structural(pid))
      if (fresh) useStructuralDraft.getState().reset(pid, fresh)
    },
  })
}

export function useSaveDev(pid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => {
      const d = useStageDraft.getState().drafts[pid]
      return api.dev.save(pid, { nodes: d.nodes, edges: d.edges })
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.dev(pid) }),
        qc.invalidateQueries({ queryKey: keys.audit }),
        qc.invalidateQueries({ queryKey: keys.projects }),
      ])
      const fresh = qc.getQueryData<DevDoc>(keys.dev(pid))
      if (fresh) useStageDraft.getState().reset(pid, fresh)
    },
  })
}
