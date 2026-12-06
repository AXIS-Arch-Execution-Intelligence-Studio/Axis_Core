import { useEffect, useState } from 'react'
import { api } from './api'
import { SYNC_INTERVAL_MS } from './config'
import { keys, queryClient } from './queryClient'
import { canAutoSync, syncIntegration } from './sync'
import type { Platform } from '../types'
import { toast } from '../ui'

const PROVIDERS: Platform[] = ['slack', 'github']
const NAME: Record<Platform, string> = { slack: 'Slack', github: 'GitHub' }

/** Re-renders on an interval so countdowns ("next sync in 3 min") stay fresh. */
export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(id)
  }, [everyMs])
  return now
}

/** Time of the next scheduled pull for an integration, or null when it has never synced. */
export const nextSyncAt = (lastSync: string | null) => (lastSync ? new Date(lastSync).getTime() + SYNC_INTERVAL_MS : null)

/**
 * Pulls every connected integration once its last sync is older than SYNC_INTERVAL_MS.
 * It looks at `lastSync` (kept by the backend), not a timer started at mount, so it behaves after
 * reloads and catches up after the machine sleeps. Runs only while the app is open and signed in.
 */
export function useSyncScheduler(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let stopped = false

    const tick = async () => {
      try {
        const projects = await queryClient.fetchQuery({ queryKey: keys.projects, queryFn: () => api.projects.list(), staleTime: 60_000 })
        for (const p of projects) {
          const all = await queryClient.fetchQuery({ queryKey: keys.integrations(p.id), queryFn: () => api.integrations.get(p.id), staleTime: 15_000 })
          for (const provider of PROVIDERS) {
            const integ = all[provider]
            const due = nextSyncAt(integ.lastSync)
            if (stopped || !integ.connected || !integ.sources.some((s) => s.active) || due === null || Date.now() < due || !canAutoSync(p.id, provider)) continue
            syncIntegration(p.id, provider)
              .then((out) => out?.newRules.length && toast(`New rule from ${NAME[provider]}: ${out.newRules[0]}`, 'info'))
              .catch((e: Error) => toast(`${NAME[provider]} sync failed: ${e.message} Retrying in a minute.`, 'error'))
          }
        }
      } catch {
        /* backend unreachable: try again on the next tick */
      }
    }

    void tick()
    const id = setInterval(tick, 15_000)
    return () => {
      stopped = true
      clearInterval(id)
    }
  }, [enabled])
}
