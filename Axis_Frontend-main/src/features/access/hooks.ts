import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { keys } from '../../lib/queryClient'

export const useKeys = (pid: string) => useQuery({ queryKey: keys.keys(pid), queryFn: () => api.keys.list(pid) })

export function useCreateKey(pid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (label: string) => api.keys.create(pid, label),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.keys(pid) }),
  })
}

export function useRevokeKey(pid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (keyId: string) => api.keys.revoke(pid, keyId),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.keys(pid) }),
  })
}
