import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '../../lib/api'
import { SESSION_EXPIRED_EVENT, SESSION_KEY } from '../../lib/api/session'
import { keys } from '../../lib/queryClient'
import type { User } from '../../types'
import { toast } from '../../ui'
import { useStageDraft, useStructuralDraft } from '../canvas/drafts'
import { useFetchedLog } from '../integrations/fetchedLog'

/** Drop everything that belongs to the previous user: cached server data and unsaved canvas drafts. */
function resetUserState(qc: QueryClient) {
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] })
  useStructuralDraft.setState({ drafts: {} })
  useStageDraft.setState({ drafts: {} })
  useFetchedLog.getState().clearAll()
}

/** The signed-in user, or null. Everything behind RequireAuth hangs off this. */
export const useMe = () => useQuery({ queryKey: keys.me, queryFn: () => api.auth.me(), staleTime: Infinity, retry: false })

export function useLogin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) => api.auth.login(email, password),
    onSuccess: () => {
      resetUserState(qc)
      return qc.invalidateQueries({ queryKey: keys.me })
    },
  })
}

export function useSignup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; email: string; password: string }) => api.auth.signup(input),
    onSuccess: () => {
      resetUserState(qc)
      return qc.invalidateQueries({ queryKey: keys.me })
    },
  })
}

export function useLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.auth.logout(),
    onSettled: () => {
      resetUserState(qc)
      qc.setQueryData(keys.me, null)
    },
  })
}

/**
 * Keeps the UI in step with the session:
 *  - the backend rejected our token and it could not be refreshed → say so and drop to the login screen
 *  - the user signed out (or in) in another tab → follow it
 */
export function useSessionWatch() {
  const qc = useQueryClient()
  useEffect(() => {
    const signedOut = () => {
      resetUserState(qc)
      qc.setQueryData(keys.me, null)
    }
    const onExpired = () => {
      if (qc.getQueryData<User | null>(keys.me)) toast('Your session expired. Please sign in again.', 'info')
      signedOut()
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SESSION_KEY) return
      if (e.newValue === null) signedOut()
      else void qc.invalidateQueries({ queryKey: keys.me })
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired)
      window.removeEventListener('storage', onStorage)
    }
  }, [qc])
}
