import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { keys } from '../../lib/queryClient'
import type { DocEntry } from '../../types'
import { toast } from '../../ui'

export const useRules = (pid: string) => useQuery({ queryKey: keys.rules(pid), queryFn: () => api.rules.list(pid) })

const processing = (docs?: DocEntry[]) => docs?.some((d) => d.status === 'Processing') ?? false

/** Polls while a document is being processed, then refreshes the rules it produced. */
export function useDocs(pid: string) {
  const qc = useQueryClient()
  return useQuery({
    queryKey: keys.docs(pid),
    queryFn: async () => {
      const before = qc.getQueryData<DocEntry[]>(keys.docs(pid))
      const docs = await api.docs.list(pid)
      for (const d of docs) {
        const was = before?.find((x) => x.id === d.id)
        if (was?.status === 'Processing' && d.status === 'Indexed') toast(`${d.name} indexed — ${d.extracted} rules extracted.`)
        if (was?.status === 'Processing' && d.status === 'Failed') toast('The document could not be processed.', 'error')
      }
      if (processing(before) && !processing(docs)) {
        void qc.invalidateQueries({ queryKey: keys.rules(pid) })
        void qc.invalidateQueries({ queryKey: keys.audit })
      }
      return docs
    },
    refetchInterval: (q) => (processing(q.state.data) ? 1500 : false),
  })
}

export function useUploadDoc(pid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (file: File) => api.docs.upload(pid, file),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.docs(pid) }),
  })
}

export function useRemoveDoc(pid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (docId: string) => api.docs.remove(pid, docId),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: keys.docs(pid) }), qc.invalidateQueries({ queryKey: keys.rules(pid) })]),
  })
}
