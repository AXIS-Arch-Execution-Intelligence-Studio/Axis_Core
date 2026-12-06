import type { UnifiedEvidence } from '../../unified/schema'

/** The parts of a Slack message we read (conversations.history / conversations.replies). */
export interface SlackMessage {
  type?: string
  subtype?: string
  user?: string
  bot_id?: string
  username?: string
  text?: string
  ts: string
  thread_ts?: string
  reply_count?: number
  latest_reply?: string
  edited?: { user?: string; ts: string }
  reactions?: { name: string; count: number }[]
}

export interface SlackUser {
  name: string
  handle?: string
}

export interface SlackContext {
  channelId: string
  channelName: string
  /** workspace URL from auth.test, e.g. "https://acme.slack.com/" */
  teamUrl: string
  user: (id: string) => SlackUser | undefined
}

/** Messages that are room housekeeping, not discussion. */
const SKIP_SUBTYPES = new Set([
  'channel_join',
  'channel_leave',
  'channel_topic',
  'channel_purpose',
  'channel_name',
  'channel_archive',
  'channel_unarchive',
  'group_join',
  'group_leave',
  'pinned_item',
  'unpinned_item',
  'tombstone',
  'message_deleted',
])

/** Ids mentioned in a message (`<@U123>`), so their names can be fetched before the text is cleaned. */
export const mentionedUserIds = (text: string): string[] => [...text.matchAll(/<@([UW][A-Z0-9]+)/g)].map((m) => m[1])

/** Slack mrkdwn → plain text: mentions become names, links keep their label, formatting marks go away. */
export function cleanSlackText(text: string, user: (id: string) => SlackUser | undefined): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|([^>]+))?>/g, (_, id: string, label?: string) => `@${user(id)?.handle ?? user(id)?.name ?? label ?? id}`)
    .replace(/<#([CG][A-Z0-9]+)(?:\|([^>]+))?>/g, (_, id: string, label?: string) => `#${label ?? id}`)
    .replace(/<!subteam\^[A-Z0-9]+(?:\|([^>]+))?>/g, (_, label?: string) => label ?? '@group')
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, '@$1')
    .replace(/<(https?:[^>|]+)\|([^>]+)>/g, '$2 ($1)')
    .replace(/<(https?:[^>|]+)>/g, '$1')
    .replace(/<mailto:([^>|]+)(?:\|([^>]+))?>/g, (_, address: string, label?: string) => label ?? address)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/```([\s\S]*?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/(^|[\s(])~([^~\n]+)~(?=[\s).,!?:;]|$)/g, '$1$2')
    .trim()
}

const iso = (ts: string) => new Date(parseFloat(ts) * 1000).toISOString()

/** One Slack message → one piece of evidence, or null when it is not worth sending. */
export function normalizeSlackMessage(msg: SlackMessage, ctx: SlackContext): UnifiedEvidence | null {
  if (msg.subtype && SKIP_SUBTYPES.has(msg.subtype)) return null
  const content = cleanSlackText(msg.text ?? '', ctx.user)
  if (!content) return null

  const isReply = !!msg.thread_ts && msg.thread_ts !== msg.ts
  const author = msg.user
    ? { externalId: msg.user, name: ctx.user(msg.user)?.name ?? msg.user, handle: ctx.user(msg.user)?.handle }
    : msg.bot_id
      ? { externalId: msg.bot_id, name: msg.username ?? 'Bot' }
      : null

  return {
    provider: 'slack',
    sourceExternalId: ctx.channelId,
    externalId: `${ctx.channelId}:${msg.ts}`,
    evidenceType: isReply ? 'thread_reply' : 'message',
    author,
    content,
    url: `${ctx.teamUrl.replace(/\/?$/, '/')}archives/${ctx.channelId}/p${msg.ts.replace('.', '')}${isReply ? `?thread_ts=${msg.thread_ts}&cid=${ctx.channelId}` : ''}`,
    itemStatus: msg.edited ? 'edited' : 'active',
    parentExternalId: isReply ? `${ctx.channelId}:${msg.thread_ts}` : null,
    createdAt: iso(msg.ts),
    updatedAt: msg.edited ? iso(msg.edited.ts) : null,
    meta: {
      channel: ctx.channelName,
      replyCount: msg.reply_count ?? 0,
      reactions: (msg.reactions ?? []).reduce((n, r) => n + r.count, 0),
    },
  }
}
