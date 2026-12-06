import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { keys } from '../../lib/queryClient'

export const useAudit = () => useQuery({ queryKey: keys.audit, queryFn: () => api.audit.list() })
