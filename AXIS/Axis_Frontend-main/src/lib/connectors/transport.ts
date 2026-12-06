/**
 * The `fetch` every connector uses. In the browser it is the normal one; the Tauri build swaps in the
 * HTTP plugin's `fetch` here (no CORS limits, which Slack's API needs) without touching any connector.
 */
export const transport: { fetch: typeof globalThis.fetch } = {
  fetch: (input, init) => globalThis.fetch(input, init),
}

/**
 * Slack's Web API does not answer browser (CORS) requests, so in development calls go through the Vite
 * proxy (`/slack-api`). Production builds call Slack directly through the Tauri fetch above, or through
 * `VITE_SLACK_API_URL` if the team routes Slack calls via its own proxy.
 */
export const SLACK_API_URL: string =
  (import.meta.env.VITE_SLACK_API_URL as string | undefined) ?? (import.meta.env.DEV ? '/slack-api/' : 'https://slack.com/api/')

export const GITHUB_API_URL: string = (import.meta.env.VITE_GITHUB_API_URL as string | undefined) ?? 'https://api.github.com'

/** How far back the very first pull of a source reaches. */
export const BACKFILL_DAYS = 30
