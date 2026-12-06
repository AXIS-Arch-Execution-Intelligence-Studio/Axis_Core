import type { IntegrationSource, Platform } from '../types'
import { useUi } from '../ui'
import { api } from './api'
import { ApiError } from './api/http'
import { SYNC_RETRY_MS } from './config'
import { connectorFor } from './connectors'
import { ConnectorError } from './connectors/errors'
import type { PullResult } from './connectors/types'
import { keys, queryClient } from './queryClient'
import { useFetchedLog } from '../features/integrations/fetchedLog'
import { ingestBatchSchema, type IngestBatch } from './unified/schema'

export interface SyncOutcome {
  items: number
  newRules: string[]
}

const BATCH_SIZE = 200
const PUSH_ATTEMPTS = 3

const inFlight = new Set<string>()
const failedAt = new Map<string, number>()
/** integrations whose token is no longer valid: no point retrying until the user connects again */
const blocked = new Set<string>()

const keyOf = (pid: string, provider: Platform) => `${pid}:${provider}`

export const unblockSync = (pid: string, provider: Platform) => {
  blocked.delete(keyOf(pid, provider))
  failedAt.delete(keyOf(pid, provider))
  useUi.getState().setSyncError(keyOf(pid, provider), null)
}

/** True unless a pull is running, one failed recently, or the connection needs to be re-authorized. */
export const canAutoSync = (pid: string, provider: Platform) => {
  const key = keyOf(pid, provider)
  return !inFlight.has(key) && !blocked.has(key) && Date.now() - (failedAt.get(key) ?? 0) > SYNC_RETRY_MS
}

/** Sending to Core is retried (network errors and 5xx only); a 4xx means the request itself is wrong. */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (e) {
      const transient = e instanceof ApiError && (e.status === 0 || e.status >= 500)
      if (!transient || attempt >= PUSH_ATTEMPTS) throw e
      await new Promise((r) => setTimeout(r, 500 * 3 ** (attempt - 1)))
    }
  }
}

/** One source's pull → validated batches of at most BATCH_SIZE items; the resume cursor rides on the last one. */
async function push(pid: string, provider: Platform, source: IntegrationSource, lastSync: string | null, pulled: PullResult) {
  const chunks: PullResult['items'][] = []
  for (let i = 0; i < pulled.items.length; i += BATCH_SIZE) chunks.push(pulled.items.slice(i, i + BATCH_SIZE))
  if (chunks.length === 0) chunks.push([]) // still tell Core the source was checked
  const result = { accepted: 0, newRules: [] as string[] }

  for (const [i, items] of chunks.entries()) {
    const batch: IngestBatch = ingestBatchSchema.parse({
      provider,
      source: {
        provider,
        externalId: source.id,
        kind: provider === 'slack' ? 'slack_channel' : 'github_repo',
        name: source.name,
        isActive: true,
        lastSyncedAt: lastSync,
      },
      items,
      cursor: i === chunks.length - 1 ? pulled.cursor : source.cursor,
      fetchedAt: new Date().toISOString(),
    })
    const res = await withRetry(() => api.integrations.ingest(pid, batch))
    result.accepted += res.accepted
    result.newRules.push(...res.newRules)
  }
  return result
}

/**
 * One pull for one integration: lease a token → each active source pulls new items → items are sent
 * to Core in validated batches. A source that fails does not stop the others; failures are reported together.
 * Returns null if nothing could run.
 */
export async function syncIntegration(pid: string, provider: Platform): Promise<SyncOutcome | null> {
  const key = keyOf(pid, provider)
  const ui = useUi.getState()
  if (inFlight.has(key) || blocked.has(key)) return null

  inFlight.add(key)
  ui.setSyncing(key, true)
  try {
    const integ = (await api.integrations.get(pid))[provider]
    const sources = integ.sources.filter((s) => s.active)
    if (!integ.connected || sources.length === 0) return { items: 0, newRules: [] }

    const { token } = await api.integrations.leaseToken(pid, provider)
    const connector = await connectorFor(provider, token)
    const out: SyncOutcome = { items: 0, newRules: [] }
    const failures: string[] = []
    let reauth = false

    for (const [i, source] of sources.entries()) {
      ui.setSyncStatus(key, `Syncing ${source.name} (${i + 1}/${sources.length})…`)
      try {
        const pulled = await connector.pull({ source, token })
        useFetchedLog.getState().add(pid, provider, source.name, pulled.items) // so the Integrations tab can show what came in
        const res = await push(pid, provider, source, integ.lastSync, pulled)
        out.items += res.accepted
        out.newRules.push(...res.newRules)
      } catch (e) {
        if (!(e instanceof ConnectorError)) throw e // Core / validation problems stop the whole sync
        if (e.needsReauth) {
          failures.splice(0, failures.length, e.message) // the token is bad for every source: one plain message
          reauth = true
          break
        }
        failures.push(`${source.name}: ${e.message}`)
      }
    }

    if (failures.length) {
      const message = failures.length === 1 ? failures[0] : `${failures.length} sources failed — ${failures.join(' · ')}`
      if (reauth) blocked.add(key)
      failedAt.set(key, Date.now())
      ui.setSyncError(key, { message, needsReauth: reauth })
      throw new ConnectorError(message, reauth ? 'reauth' : 'partial', reauth)
    }

    failedAt.delete(key)
    ui.setSyncError(key, null)
    return out
  } catch (e) {
    if (!(e instanceof ConnectorError)) {
      failedAt.set(key, Date.now())
      ui.setSyncError(key, { message: (e as Error).message, needsReauth: false })
    }
    throw e
  } finally {
    inFlight.delete(key)
    ui.setSyncing(key, false)
    ui.setSyncStatus(key, null)
    void queryClient.invalidateQueries({ queryKey: keys.integrations(pid) })
    void queryClient.invalidateQueries({ queryKey: keys.rules(pid) })
    void queryClient.invalidateQueries({ queryKey: keys.audit })
  }
}
