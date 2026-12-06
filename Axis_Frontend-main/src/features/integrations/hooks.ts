import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { keys } from '../../lib/queryClient'
import type { Integrations, Platform, SourceOption } from '../../types'
import { useUi } from '../../ui'

export const useIntegrations = (pid: string) => useQuery({ queryKey: keys.integrations(pid), queryFn: () => api.integrations.get(pid) })

export const useIsSyncing = (pid: string, provider: Platform) => useUi((s) => !!s.syncing[`${pid}:${provider}`])

export function useConnect(pid: string, provider: Platform) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { account: string; sources: SourceOption[] }) => api.integrations.connect(pid, provider, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.integrations(pid) }),
  })
}

export function useDisconnect(pid: string, provider: Platform) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.integrations.disconnect(pid, provider),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.integrations(pid) }),
  })
}

/** Toggle one channel / repository; the switch flips immediately and rolls back if the server refuses. */
export function useToggleSource(pid: string, provider: Platform) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ sourceId, active }: { sourceId: string; active: boolean }) => api.integrations.setSourceActive(pid, provider, sourceId, active),
    onMutate: async ({ sourceId, active }) => {
      await qc.cancelQueries({ queryKey: keys.integrations(pid) })
      const prev = qc.getQueryData<Integrations>(keys.integrations(pid))
      if (prev)
        qc.setQueryData<Integrations>(keys.integrations(pid), {
          ...prev,
          [provider]: { ...prev[provider], sources: prev[provider].sources.map((s) => (s.id === sourceId ? { ...s, active } : s)) },
        })
      return { prev }
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(keys.integrations(pid), ctx.prev),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.integrations(pid) }),
  })
}
