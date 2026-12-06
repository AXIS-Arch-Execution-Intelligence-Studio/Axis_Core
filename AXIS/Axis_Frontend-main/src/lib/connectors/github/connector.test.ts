import { afterEach, describe, expect, it } from 'vitest'
import { startFakeApi, type Call, type Reply } from '../../../test/fakeServer'
import { ConnectorError } from '../errors'
import { createGithubConnector } from './connector'

const TOKEN = 'ghp_test'
const priya = { id: 7, login: 'priya-nair', type: 'User' }
const bot = { id: 8, login: 'dependabot[bot]', type: 'Bot' }
const source = (cursor: string | null) => ({ id: '9001', name: 'acme/core', active: true, cursor })

const pr = (number: number, updated: string, over: object = {}) => ({
  node_id: `PR_${number}`,
  number,
  title: `PR ${number}`,
  body: `body ${number}`,
  html_url: `https://github.com/acme/core/pull/${number}`,
  state: 'open',
  merged_at: null,
  created_at: updated,
  updated_at: updated,
  user: priya,
  labels: [],
  ...over,
})
const comment = (id: number, at: string, over: object = {}) => ({
  node_id: `C_${id}`,
  body: `comment ${id}`,
  html_url: `https://github.com/acme/core#c${id}`,
  created_at: at,
  updated_at: at,
  user: priya,
  issue_url: 'https://api.github.com/repos/acme/core/issues/3',
  pull_request_url: 'https://api.github.com/repos/acme/core/pulls/12',
  ...over,
})

let server: Awaited<ReturnType<typeof startFakeApi>> | undefined
afterEach(async () => {
  await server?.close()
  server = undefined
})

async function connectorWith(handler: (c: Call, origin: string) => Reply, sleeps: number[] = []) {
  server = await startFakeApi(handler)
  return createGithubConnector({ baseUrl: server.url, sleep: async (ms) => void sleeps.push(ms) })
}

/** what GitHub returns for a repo with some recent activity */
const activeRepo = (c: Call, origin: string): Reply => {
  switch (c.path) {
    case '/repos/acme/core/pulls':
      return c.params.page === '2'
        ? { body: [pr(5, '2024-01-01T00:00:00Z')] }
        : { headers: { Link: `<${origin}/repos/acme/core/pulls?page=2>; rel="next"` }, body: [pr(12, '2024-11-10T09:00:00Z', { merged_at: '2024-11-10T10:00:00Z', state: 'closed' }), pr(11, '2024-11-09T09:00:00Z')] }
    case '/repos/acme/core/issues':
      return { body: [{ ...pr(3, '2024-11-10T08:00:00Z'), merged_at: undefined }, { ...pr(12, '2024-11-10T09:00:00Z'), pull_request: {} }] }
    case '/repos/acme/core/issues/comments':
      return { body: [comment(1, '2024-11-10T11:00:00Z'), comment(2, '2024-11-10T11:05:00Z', { user: bot })] }
    case '/repos/acme/core/pulls/comments':
      return { body: [comment(3, '2024-11-10T09:30:00Z', { path: 'src/db.ts' })] }
    case '/repos/acme/core/pulls/12/reviews':
      return {
        body: [
          { node_id: 'R_1', body: 'Please add a rollback plan.', state: 'CHANGES_REQUESTED', html_url: 'https://github.com/r1', submitted_at: '2024-11-10T09:10:00Z', user: priya },
          { node_id: 'R_2', body: '', state: 'APPROVED', html_url: 'https://github.com/r2', submitted_at: '2024-11-10T09:20:00Z', user: priya },
        ],
      }
    case '/repos/acme/core/pulls/11/reviews':
      return { body: [] }
    default:
      return { status: 404, body: { message: 'Not Found' } }
  }
}

describe('github connector', () => {
  it('identifies the account', async () => {
    const gh = await connectorWith(() => ({ body: { login: 'tess' } }))
    expect(await gh.identify(TOKEN)).toEqual({ account: 'github.com/tess' })
  })

  it('lists repositories across pages', async () => {
    const gh = await connectorWith((c, origin) =>
      c.params.page === '2'
        ? { body: [{ id: 3, full_name: 'acme/docs' }] }
        : { headers: { Link: `<${origin}/user/repos?page=2>; rel="next"` }, body: [{ id: 1, full_name: 'acme/core' }, { id: 2, full_name: 'acme/infra' }] },
    )
    expect(await gh.listSources(TOKEN)).toEqual([
      { id: '1', name: 'acme/core' },
      { id: '2', name: 'acme/infra' },
      { id: '3', name: 'acme/docs' },
    ])
  })

  it('pulls pull requests, issues, reviews and comments since the cursor', async () => {
    const gh = await connectorWith(activeRepo)
    const before = Date.now()
    const out = await gh.pull({ source: source('2024-11-08T00:00:00Z'), token: TOKEN })

    expect(out.items.map((i) => `${i.evidenceType}:${i.externalId}`)).toEqual([
      'pull_request:PR_11',
      'issue:PR_3', // issue 3, oldest-created first
      'pull_request:PR_12',
      'pr_review:R_1',
      'pr_comment:C_3',
      'issue_comment:C_1',
    ])
    // the pull request that also shows up in the issues list is not sent twice; bots and bare approvals are dropped
    expect(out.items.filter((i) => i.externalId === 'PR_12')).toHaveLength(1)
    expect(out.items.find((i) => i.externalId === 'C_2')).toBeUndefined()
    expect(out.items.find((i) => i.externalId === 'R_2')).toBeUndefined()
    expect(out.items.find((i) => i.externalId === 'PR_12')).toMatchObject({ itemStatus: 'merged', url: 'https://github.com/acme/core/pull/12' })
    expect(out.items.find((i) => i.externalId === 'R_1')).toMatchObject({ parentExternalId: 'acme/core#12', content: 'Please add a rollback plan.' })

    // repo-wide lists used the cursor as `since`; the old PR on page 2 stopped paging
    expect(server!.calls.find((c) => c.path === '/repos/acme/core/issues')!.params.since).toBe('2024-11-08T00:00:00Z')
    expect(server!.calls.filter((c) => c.path === '/repos/acme/core/pulls')).toHaveLength(2)
    expect(server!.calls.every((c) => c.token === TOKEN)).toBe(true)

    // the next cursor is when this pull started (nothing in between can be missed)
    expect(new Date(out.cursor!).getTime()).toBeGreaterThanOrEqual(before - 1000)
  })

  it('first pull reaches back about 30 days', async () => {
    const gh = await connectorWith(activeRepo)
    await gh.pull({ source: source(null), token: TOKEN })
    const since = new Date(server!.calls.find((c) => c.path === '/repos/acme/core/issues')!.params.since).getTime()
    expect(since).toBeGreaterThan(Date.now() - 31 * 86400_000)
    expect(since).toBeLessThan(Date.now() - 29 * 86400_000)
  })

  it('waits out a short rate limit and carries on', async () => {
    const sleeps: number[] = []
    let first = true
    const gh = await connectorWith((c, origin) => {
      if (c.path === '/repos/acme/core/pulls' && first) {
        first = false
        return { status: 403, headers: { 'retry-after': '2' }, body: { message: 'You have exceeded a secondary rate limit.' } }
      }
      return activeRepo(c, origin)
    }, sleeps)
    const out = await gh.pull({ source: source('2024-11-08T00:00:00Z'), token: TOKEN })
    expect(sleeps).toEqual([2000])
    expect(out.items.length).toBeGreaterThan(0)
  })

  it('reports a long rate limit instead of waiting for it', async () => {
    const reset = String(Math.floor(Date.now() / 1000) + 3600)
    const gh = await connectorWith(() => ({ status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }, body: { message: 'API rate limit exceeded' } }))
    const err = await gh.pull({ source: source(null), token: TOKEN }).catch((e) => e)
    expect(err).toBeInstanceOf(ConnectorError)
    expect(err).toMatchObject({ code: 'rate_limited', needsReauth: false })
  })

  it('asks the user to connect again when the token is rejected', async () => {
    const gh = await connectorWith(() => ({ status: 401, body: { message: 'Bad credentials' } }))
    const err = await gh.identify('bad').catch((e) => e)
    expect(err).toMatchObject({ code: 'bad_credentials', needsReauth: true })
    expect(err.message).toContain('Connect GitHub again')
  })

  it('explains a repository it cannot see', async () => {
    const gh = await connectorWith(() => ({ status: 404, body: { message: 'Not Found' } }))
    const err = await gh.pull({ source: source(null), token: TOKEN }).catch((e) => e)
    expect(err).toMatchObject({ code: 'not_found', needsReauth: false })
    expect(err.message).toContain('acme/core')
  })
})
