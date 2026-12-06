import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { keys } from '../../lib/queryClient'
import { useStageDraft, useStructuralDraft } from '../canvas/drafts'

export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: () => api.projects.list() })

export const useProject = (pid: string | undefined) => {
  const q = useProjects()
  return { ...q, data: q.data?.find((p) => p.id === pid) }
}

export function useCreateProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; description: string }) => api.projects.create(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.projects }),
  })
}

export function useUpdateProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string; name?: string; description?: string }) => api.projects.update(id, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.projects }),
  })
}

export function useDeleteProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.projects.remove(id),
    onSuccess: (_d, id) => {
      for (const k of [keys.structural(id), keys.dev(id), keys.docs(id), keys.rules(id), keys.integrations(id), keys.keys(id)]) qc.removeQueries({ queryKey: k })
      useStructuralDraft.getState().discard(id)
      useStageDraft.getState().discard(id)
      return Promise.all([qc.invalidateQueries({ queryKey: keys.projects }), qc.invalidateQueries({ queryKey: keys.audit })])
    },
  })
}
