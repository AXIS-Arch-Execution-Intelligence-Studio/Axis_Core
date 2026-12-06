import { afterEach, describe, expect, it } from 'vitest'
import { startFakeApi, type Call, type Reply } from '../../../test/fakeServer'
import { ConnectorError } from '../errors'
import { createSlackConnector } from './connector'

const TOKEN = 'xoxb-test'
const method = (c: Call) => c.path.split('/').pop()!
const ok = (body: object): Reply => ({ body: { ok: true, ...body } })
const fail = (error: string, extra: object = {}): Reply => ({ body: { ok: false, error, ...extra } })

const PEOPLE: Record<string, { id: string; name: string; real_name: string }> = {
  U1: { id: 'U1', name: 'priya.nair', real_name: 'Priya Nair' },
  U2: { id: 'U2', name: 'marcus.tran', real_name: 'Marcus Tran' },
}
const source = (cursor: string | null) => ({ id: 'C1', name: '#backend', active: true, cursor })

let server: Awaited<ReturnType<typeof startFakeApi>> | undefined
afterEach(async () => {
  await server?.close()
  server = undefined
})

async function connectorWith(handler: (c: Call) => Reply) {
  server = await startFakeApi((c) => handler(c))
  return createSlackConnector({ slackApiUrl: `${server.url}/api/`, retryMinTimeoutMs: 10 })
}

/** history / replies / users the same way Slack would answer them */
const baseHandler = (history: (c: Call) => Reply, replies: (c: Call) => Reply = () => ok({ messages: [] })) => (c: Call): Reply => {
  switch (method(c)) {
    case 'auth.test':
      return ok({ url: 'https://acme.slack.com/', team: 'Acme' })
    case 'conversations.history':
      return history(c)
    case 'conversations.replies':
      return replies(c)
    case 'users.info':
      return ok({ user: PEOPLE[c.params.user] })
    default:
      return fail('unknown_method')
  }
}

describe('slack connector', () => {
  it('identifies the workspace by its address', async () => {
    const slack = await connectorWith(baseHandler(() => ok({})))
    expect(await slack.identify(TOKEN)).toEqual({ account: 'acme.slack.com' })
  })

  it('lists channels across pages, sorted, with a # prefix', async () => {
    const slack = await connectorWith((c) =>
      c.params.cursor === 'p2' ? ok({ channels: [{ id: 'C0', name: 'arch-decisions' }] }) : ok({ channels: [{ id: 'C2', name: 'random' }, { id: 'C1', name: 'backend' }], response_metadata: { next_cursor: 'p2' } }),
    )
    expect(await slack.listSources(TOKEN)).toEqual([
      { id: 'C0', name: '#arch-decisions' },
      { id: 'C1', name: '#backend' },
      { id: 'C2', name: '#random' },
    ])
  })

  it('first pull: reads every page and thread, skips joins, resolves names, returns the newest ts as cursor', async () => {
    const slack = await connectorWith(
      baseHandler(
        (c) =>
          c.params.cursor === 'h2'
            ? ok({ messages: [{ ts: '1731057000.000050', user: 'U2', text: 'older message' }] })
            : ok({
                messages: [
                  { ts: '1731063600.000300', thread_ts: '1731063600.000300', user: 'U1', text: 'Ship it behind a flag, <@U2>', reply_count: 2, latest_reply: '1731063900.000500' },
                  { ts: '1731060000.000100', subtype: 'channel_join', user: 'U2', text: 'joined' },
                ],
                response_metadata: { next_cursor: 'h2' },
              }),
        () =>
          ok({
            messages: [
              { ts: '1731063600.000300', thread_ts: '1731063600.000300', user: 'U1', text: 'parent' },
              { ts: '1731063700.000400', thread_ts: '1731063600.000300', user: 'U2', text: '+1' },
              { ts: '1731063900.000500', thread_ts: '1731063600.000300', user: 'U1', text: 'done' },
            ],
          }),
      ),
    )

    const out = await slack.pull({ source: source(null), token: TOKEN })

    expect(out.items.map((i) => [i.evidenceType, i.content])).toEqual([
      ['message', 'older message'],
      ['message', 'Ship it behind a flag, @marcus.tran'],
      ['thread_reply', '+1'],
      ['thread_reply', 'done'],
    ])
    expect(out.items[2]).toMatchObject({ parentExternalId: 'C1:1731063600.000300', author: { name: 'Marcus Tran' }, externalId: 'C1:1731063700.000400' })
    expect(out.items[1].url).toBe('https://acme.slack.com/archives/C1/p1731063600000300')
    expect(out.cursor).toBe('1731063900.000500')

    // a first pull reaches back ~30 days, and every request carried the token
    const history = server!.calls.find((c) => method(c) === 'conversations.history')!
    expect(Number(history.params.oldest)).toBeGreaterThan(Date.now() / 1000 - 31 * 86400)
    expect(Number(history.params.oldest)).toBeLessThan(Date.now() / 1000 - 29 * 86400)
    expect(server!.calls.every((c) => c.token === TOKEN)).toBe(true)
  })

  it('later pull: sends only what is new, including a new reply on an older thread (3-day lookback)', async () => {
    const cursor = '1731063900.000500'
    const slack = await connectorWith(
      baseHandler(
        () =>
          ok({
            messages: [
              { ts: '1731064200.000700', user: 'U1', text: 'a brand new message' },
              { ts: '1731063600.000300', thread_ts: '1731063600.000300', user: 'U1', text: 'old parent', reply_count: 3, latest_reply: '1731064500.000900' },
              { ts: '1731060500.000050', user: 'U2', text: 'old, already sent' },
            ],
          }),
        () =>
          ok({
            messages: [
              { ts: '1731063600.000300', thread_ts: '1731063600.000300', user: 'U1', text: 'old parent' },
              { ts: '1731063700.000400', thread_ts: '1731063600.000300', user: 'U2', text: 'old reply' },
              { ts: '1731064500.000900', thread_ts: '1731063600.000300', user: 'U2', text: 'a new reply on an old thread' },
            ],
          }),
      ),
    )

    const out = await slack.pull({ source: source(cursor), token: TOKEN })

    expect(out.items.map((i) => i.content)).toEqual(['a brand new message', 'a new reply on an old thread'])
    expect(out.cursor).toBe('1731064500.000900')
    const history = server!.calls.find((c) => method(c) === 'conversations.history')!
    expect(Number(history.params.oldest)).toBeCloseTo(1731063900.0005 - 3 * 86400, 0)
  })

  it('keeps the cursor when nothing is new', async () => {
    const slack = await connectorWith(baseHandler(() => ok({ messages: [{ ts: '1731000000.000100', user: 'U1', text: 'old' }] })))
    const out = await slack.pull({ source: source('1731063900.000500'), token: TOKEN })
    expect(out.items).toEqual([])
    expect(out.cursor).toBe('1731063900.000500')
  })

  it('waits out a Slack rate limit and carries on', async () => {
    let first = true
    const slack = await connectorWith(
      baseHandler(() => {
        if (first) {
          first = false
          return { status: 429, headers: { 'Retry-After': '1' }, body: { ok: false, error: 'ratelimited' } }
        }
        return ok({ messages: [{ ts: '1731064200.000700', user: 'U1', text: 'after the wait' }] })
      }),
    )
    const out = await slack.pull({ source: source('1731063900.000500'), token: TOKEN })
    expect(out.items.map((i) => i.content)).toEqual(['after the wait'])
    expect(server!.calls.filter((c) => method(c) === 'conversations.history')).toHaveLength(2)
  }, 15_000)

  it('asks the user to connect again when the token is rejected', async () => {
    const slack = await connectorWith(() => fail('invalid_auth'))
    const err = await slack.pull({ source: source(null), token: 'bad' }).catch((e) => e)
    expect(err).toBeInstanceOf(ConnectorError)
    expect(err).toMatchObject({ code: 'invalid_auth', needsReauth: true })
    expect(err.message).toContain('Connect Slack again')
  })

  it('names a missing permission', async () => {
    const slack = await connectorWith(() => fail('missing_scope', { needed: 'channels:history' }))
    const err = await slack.listSources(TOKEN).catch((e) => e)
    expect(err).toMatchObject({ code: 'missing_scope', needsReauth: true })
    expect(err.message).toContain('channels:history')
  })

  it('explains a channel the app is not in, without asking to reconnect', async () => {
    const slack = await connectorWith(baseHandler(() => fail('not_in_channel')))
    const err = await slack.pull({ source: source(null), token: TOKEN }).catch((e) => e)
    expect(err).toMatchObject({ code: 'not_in_channel', needsReauth: false })
    expect(err.message).toContain('#backend')
  })
})
