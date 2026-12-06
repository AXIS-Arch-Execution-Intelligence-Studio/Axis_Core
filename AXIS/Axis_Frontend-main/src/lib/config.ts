/** How often connected Slack / GitHub sources are pulled. */
export const SYNC_INTERVAL_MS = 5 * 60_000

/** After a failed pull, wait this long before the scheduler tries that source again. */
export const SYNC_RETRY_MS = 60_000

/** MCP endpoint shown on the Developer Access screen (comes from the backend later). */
export const MCP_ENDPOINT = import.meta.env.VITE_MCP_URL ?? 'http://localhost:8443/mcp'

/** Origins allowed to report an OAuth result back to the app through postMessage. */
export const OAUTH_ORIGINS: string[] = [
  typeof window === 'undefined' ? '' : window.location.origin,
  import.meta.env.VITE_CORE_API_URL,
  import.meta.env.VITE_AUTH_BROKER_URL,
]
  .filter(Boolean)
  .map((u) => new URL(u as string, 'http://localhost').origin)
