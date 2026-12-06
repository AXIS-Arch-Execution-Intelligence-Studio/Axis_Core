import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { useUi } from '../ui'
import { ApiError } from './api/http'

/** A request that never got an answer means the backend is down; any answer means it is up. */
const reachable = (up: boolean) => useUi.getState().setOffline(!up)
const onFailure = (e: unknown) => e instanceof ApiError && e.status === 0 && reachable(false)

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onFailure, onSuccess: () => reachable(true) }),
  mutationCache: new MutationCache({ onError: onFailure, onSuccess: () => reachable(true) }),
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnWindowFocus: false,
      // client errors (4xx) will not fix themselves; network / server errors get two retries
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
})

/** Query keys in one place so mutations and the sync engine invalidate the same things. */
export const keys = {
  me: ['me'] as const,
  projects: ['projects'] as const,
  structural: (pid: string) => ['structural', pid] as const,
  dev: (pid: string) => ['dev', pid] as const,
  docs: (pid: string) => ['docs', pid] as const,
  rules: (pid: string) => ['rules', pid] as const,
  integrations: (pid: string) => ['integrations', pid] as const,
  keys: (pid: string) => ['keys', pid] as const,
  audit: ['audit'] as const,
}
