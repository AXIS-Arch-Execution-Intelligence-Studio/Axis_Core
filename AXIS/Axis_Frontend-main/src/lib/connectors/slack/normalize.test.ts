import { describe, expect, it } from 'vitest'
import { unifiedEvidenceSchema } from '../../unified/schema'
import { cleanSlackText, mentionedUserIds, normalizeSlackMessage, type SlackContext } from './normalize'

const people = { U1: { name: 'Priya Nair', handle: 'priya.nair' }, U2: { name: 'Marcus Tran', handle: 'marcus.tran' } } as const
const user = (id: string) => (people as Record<string, { name: string; handle: string }>)[id]
const ctx: SlackContext = { channelId: 'C01BACK', channelName: '#backend', teamUrl: 'https://acme.slack.com/', user }

describe('cleanSlackText', () => {
  it('turns mentions, channels and groups into readable text', () => {
    expect(cleanSlackText('hey <@U1> and <@U9|zed>, see <#C02|arch-decisions> <!subteam^S1|@backend-team> <!here>', user)).toBe(
      'hey @priya.nair and @zed, see #arch-decisions @backend-team @here',
    )
  })

  it('keeps link labels with their address', () => {
    expect(cleanSlackText('read <https://example.com/rfc|the RFC> or <https://example.com/x> or <mailto:a@b.co|mail us>', user)).toBe(
      'read the RFC (https://example.com/rfc) or https://example.com/x or mail us',
    )
  })

  it('decodes entities and strips formatting marks', () => {
    expect(cleanSlackText('*must* use _gRPC_ &amp; ~not~ REST &lt;internally&gt; with `protobuf`', user)).toBe('must use gRPC & not REST <internally> with protobuf')
  })

  it('keeps the content of code blocks and leaves snake_case alone', () => {
    expect(cleanSlackText('run ```make build``` for get_user_id', user)).toBe('run make build for get_user_id')
  })
})

describe('mentionedUserIds', () => {
  it('finds user and workspace-user mentions', () => {
    expect(mentionedUserIds('<@U1> <@W22|x> <#C1> <@U1>')).toEqual(['U1', 'W22', 'U1'])
  })
})

describe('normalizeSlackMessage', () => {
  it('maps a top-level message to valid unified evidence', () => {
    const e = normalizeSlackMessage({ ts: '1731060000.000100', user: 'U1', text: 'All DB access goes through *Core Engine*.' }, ctx)!
    expect(unifiedEvidenceSchema.safeParse(e).success).toBe(true)
    expect(e).toMatchObject({
      provider: 'slack',
      sourceExternalId: 'C01BACK',
      externalId: 'C01BACK:1731060000.000100',
      evidenceType: 'message',
      author: { externalId: 'U1', name: 'Priya Nair', handle: 'priya.nair' },
      content: 'All DB access goes through Core Engine.',
      url: 'https://acme.slack.com/archives/C01BACK/p1731060000000100',
      itemStatus: 'active',
      parentExternalId: null,
      createdAt: '2024-11-08T10:00:00.000Z',
      updatedAt: null,
    })
  })

  it('links a thread reply to its parent and marks edits', () => {
    const e = normalizeSlackMessage(
      { ts: '1731060100.000200', thread_ts: '1731060000.000100', user: 'U2', text: 'agreed', edited: { ts: '1731060200.000000' } },
      ctx,
    )!
    expect(e.evidenceType).toBe('thread_reply')
    expect(e.parentExternalId).toBe('C01BACK:1731060000.000100')
    expect(e.url).toBe('https://acme.slack.com/archives/C01BACK/p1731060100000200?thread_ts=1731060000.000100&cid=C01BACK')
    expect(e.itemStatus).toBe('edited')
    expect(e.updatedAt).toBe('2024-11-08T10:03:20.000Z')
  })

  it('treats a thread parent as a plain message', () => {
    expect(normalizeSlackMessage({ ts: '1.0', thread_ts: '1.0', user: 'U1', text: 'start', reply_count: 3 }, ctx)!.evidenceType).toBe('message')
  })

  it('skips housekeeping messages and empty text', () => {
    expect(normalizeSlackMessage({ ts: '1.0', subtype: 'channel_join', user: 'U1', text: '<@U1> has joined' }, ctx)).toBeNull()
    expect(normalizeSlackMessage({ ts: '1.0', user: 'U1', text: '   ' }, ctx)).toBeNull()
    expect(normalizeSlackMessage({ ts: '1.0', user: 'U1' }, ctx)).toBeNull()
  })

  it('keeps bot messages with the bot as author, and falls back to the id when a name is unknown', () => {
    expect(normalizeSlackMessage({ ts: '1.0', bot_id: 'B1', username: 'deploy-bot', text: 'deployed' }, ctx)!.author).toEqual({ externalId: 'B1', name: 'deploy-bot' })
    expect(normalizeSlackMessage({ ts: '1.0', user: 'U9', text: 'hi' }, ctx)!.author).toMatchObject({ externalId: 'U9', name: 'U9' })
  })
})
