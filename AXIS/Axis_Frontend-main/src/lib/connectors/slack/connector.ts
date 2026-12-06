import '../../../shims/nodeGlobals'
import { ErrorCode, LogLevel, WebClient } from '@slack/web-api'
import type { UnifiedEvidence } from '../../unified/schema'
import { ConnectorError } from '../errors'
import { BACKFILL_DAYS, SLACK_API_URL, transport } from '../transport'
import type { Connector } from '../types'
import { mentionedUserIds, normalizeSlackMessage, type SlackMessage, type SlackUser } from './normalize'

/** New replies can land on old threads, so each pull re-reads this much history before the cursor. */
const LOOKBACK_SECONDS = 3 * 24 * 3600
const MAX_HISTORY_PAGES = 25
const MAX_THREADS = 50

export interface SlackConnectorOptions {
  slackApiUrl?: string
  /** milliseconds; tests shrink the wait between retries */
  retryMinTimeoutMs?: number
}

/** Slack error codes → what the person should do about it. */
function friendly(e: unknown, what: string): ConnectorError {
  if (e instanceof ConnectorError) return e
  const err = e as { code?: string; data?: { error?: string; needed?: string }; message?: string }
  if (err.code === ErrorCode.PlatformError) {
    const code = err.data?.error ?? 'unknown_error'
    switch (code) {
      case 'invalid_auth':
      case 'not_authed':
      case 'account_inactive':
      case 'token_revoked':
      case 'token_expired':
        return new ConnectorError('Slack did not accept this connection. Connect Slack again.', code, true)
      case 'missing_scope':
        return new ConnectorError(`The Slack connection is missing a permission${err.data?.needed ? ` (${err.data.needed})` : ''}. Connect Slack again.`, code, true)
      case 'not_in_channel':
        return new ConnectorError(`A.X.I.S. is not a member of ${what}. Invite it to the channel, or pick another.`, code)
      case 'channel_not_found':
        return new ConnectorError(`${what} was not found — it may have been deleted or made private.`, code)
      default:
        return new ConnectorError(`Slack returned an error (${code}).`, code)
    }
  }
  if (err.code === ErrorCode.RateLimitedError) return new ConnectorError('Slack is rate limiting requests. A.X.I.S. will try again shortly.', 'rate_limited')
  if (err.code === ErrorCode.RequestError || err.code === ErrorCode.HTTPError) return new ConnectorError('Could not reach Slack. Check your connection.', 'network')
  return new ConnectorError(err.message ?? 'Unexpected Slack error.', 'unknown')
}

export function createSlackConnector(opts: SlackConnectorOptions = {}): Connector {
  const client = (token: string) =>
    new WebClient(token, {
      slackApiUrl: opts.slackApiUrl ?? SLACK_API_URL,
      fetch: (input, init) => transport.fetch(input, init),
      logLevel: LogLevel.ERROR,
      retryConfig: { retries: 3, factor: 2, minTimeout: opts.retryMinTimeoutMs ?? 1000, maxTimeout: 8000 },
    })

  return {
    provider: 'slack',

    async identify(token) {
      try {
        const r = await client(token).auth.test()
        return { account: r.url ? new URL(r.url).host : (r.team ?? 'Slack workspace') }
      } catch (e) {
        throw friendly(e, 'Slack')
      }
    },

    async listSources(token) {
      try {
        const out: { id: string; name: string }[] = []
        for await (const page of client(token).paginate('conversations.list', { types: 'public_channel,private_channel', exclude_archived: true, limit: 200 })) {
          for (const c of ((page as unknown as { channels?: { id: string; name: string }[] }).channels ?? [])) out.push({ id: c.id, name: `#${c.name}` })
        }
        return out.sort((a, b) => a.name.localeCompare(b.name))
      } catch (e) {
        throw friendly(e, 'your channels')
      }
    },

    async pull({ source, token }) {
      const c = client(token)
      try {
        const auth = await c.auth.test()
        const teamUrl = auth.url ?? 'https://slack.com/'
        const cursor = source.cursor // ts of the newest message already sent, e.g. "1731063600.000200"
        const sent = cursor ? Number(cursor) : 0
        const oldest = cursor ? sent - LOOKBACK_SECONDS : Date.now() / 1000 - BACKFILL_DAYS * 24 * 3600

        // 1. history, newest first; keep only what is new, but note threads that got replies since the cursor
        const fresh: SlackMessage[] = []
        const activeThreads: SlackMessage[] = []
        let pages = 0
        for await (const page of c.paginate('conversations.history', { channel: source.id, oldest: String(oldest), limit: 200 })) {
          for (const m of (page as unknown as { messages?: SlackMessage[] }).messages ?? []) {
            if (Number(m.ts) > sent) fresh.push(m)
            if ((m.reply_count ?? 0) > 0 && Number(m.latest_reply ?? 0) > sent) activeThreads.push(m)
          }
          if (++pages >= MAX_HISTORY_PAGES) break
        }

        // 2. new replies in those threads (the parent comes back as the first reply — skip it)
        const replies: SlackMessage[] = []
        for (const parent of activeThreads.slice(0, MAX_THREADS)) {
          for await (const page of c.paginate('conversations.replies', { channel: source.id, ts: parent.ts, oldest: String(sent), limit: 200 })) {
            for (const r of (page as unknown as { messages?: SlackMessage[] }).messages ?? []) if (r.ts !== parent.ts && Number(r.ts) > sent) replies.push(r)
          }
        }

        // 3. names for authors and @mentions, one lookup per person
        const raw = [...fresh, ...replies]
        const ids = new Set<string>()
        for (const m of raw) {
          if (m.user) ids.add(m.user)
          mentionedUserIds(m.text ?? '').forEach((id) => ids.add(id))
        }
        const people = new Map<string, SlackUser>()
        await Promise.all(
          [...ids].map(async (id) => {
            try {
              const u = (await c.users.info({ user: id })).user
              if (u) people.set(id, { name: u.real_name || u.name || id, handle: u.name })
            } catch {
              /* a missing name is not worth failing the pull */
            }
          }),
        )

        // 4. normalize, oldest first
        const ctx = { channelId: source.id, channelName: source.name, teamUrl, user: (id: string) => people.get(id) }
        const items = raw
          .sort((a, b) => Number(a.ts) - Number(b.ts))
          .map((m) => normalizeSlackMessage(m, ctx))
          .filter((x): x is UnifiedEvidence => x !== null)

        const newest = raw.reduce((max, m) => Math.max(max, Number(m.ts)), sent)
        return { items, cursor: newest > sent ? raw.find((m) => Number(m.ts) === newest)!.ts : cursor }
      } catch (e) {
        throw friendly(e, source.name)
      }
    },
  }
}

export const slackConnector = createSlackConnector()
