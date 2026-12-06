import { Octokit } from '@octokit/rest'
import type { UnifiedEvidence } from '../../unified/schema'
import { ConnectorError } from '../errors'
import { BACKFILL_DAYS, GITHUB_API_URL, transport } from '../transport'
import type { Connector } from '../types'
import {
  normalizeIssue,
  normalizeIssueComment,
  normalizePull,
  normalizeReview,
  normalizeReviewComment,
  type GhComment,
  type GhIssue,
  type GhPull,
  type GhReview,
} from './normalize'

/** A rate limit that clears sooner than this is waited out; longer is reported to the user instead. */
const MAX_WAIT_MS = 30_000
/** Reviews are fetched per pull request, so cap how many a single pull will open. */
const MAX_REVIEWED_PULLS = 30

export interface GithubConnectorOptions {
  baseUrl?: string
  /** tests replace this so rate-limit waits do not take real time */
  sleep?: (ms: number) => Promise<void>
}

function friendly(e: unknown, what: string): ConnectorError {
  if (e instanceof ConnectorError) return e
  const err = e as { status?: number; message?: string; response?: { headers?: Record<string, string> } }
  switch (err.status) {
    case 401:
      return new ConnectorError('GitHub did not accept this connection. Connect GitHub again.', 'bad_credentials', true)
    case 403: {
      const h = err.response?.headers ?? {}
      if (h['x-ratelimit-remaining'] === '0' || h['retry-after']) return new ConnectorError('GitHub rate limit reached. A.X.I.S. will try again shortly.', 'rate_limited')
      return new ConnectorError(`GitHub denied access to ${what}. The connection may be missing a permission — connect GitHub again.`, 'forbidden', true)
    }
    case 404:
      return new ConnectorError(`${what} was not found, or the connection cannot see it.`, 'not_found')
    case 429:
      return new ConnectorError('GitHub rate limit reached. A.X.I.S. will try again shortly.', 'rate_limited')
    default:
      if (err.status === undefined) return new ConnectorError('Could not reach GitHub. Check your connection.', 'network')
      return new ConnectorError(`GitHub returned an error (${err.status}).`, 'unknown')
  }
}

export function createGithubConnector(opts: GithubConnectorOptions = {}): Connector {
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))

  const client = (token: string) => {
    const octokit = new Octokit({
      auth: token,
      baseUrl: opts.baseUrl ?? GITHUB_API_URL,
      request: { fetch: (input: RequestInfo | URL, init?: RequestInit) => transport.fetch(input, init) },
    })
    // wait out a short rate limit once; anything longer surfaces as an error
    octokit.hook.wrap('request', async (request, options) => {
      try {
        return await request(options)
      } catch (e) {
        const err = e as { status?: number; response?: { headers?: Record<string, string> } }
        const h = err.response?.headers ?? {}
        const limited = err.status === 429 || (err.status === 403 && (h['x-ratelimit-remaining'] === '0' || !!h['retry-after']))
        if (!limited) throw e
        const wait = h['retry-after'] ? Number(h['retry-after']) * 1000 : Math.max(0, Number(h['x-ratelimit-reset'] ?? 0) * 1000 - Date.now())
        if (wait > MAX_WAIT_MS) throw e
        await sleep(wait)
        return request(options)
      }
    })
    return octokit
  }

  return {
    provider: 'github',

    async identify(token) {
      try {
        const { data } = await client(token).rest.users.getAuthenticated()
        return { account: `github.com/${data.login}` }
      } catch (e) {
        throw friendly(e, 'your GitHub account')
      }
    },

    async listSources(token) {
      try {
        const repos = await client(token).paginate('GET /user/repos', { per_page: 100, sort: 'updated', affiliation: 'owner,collaborator,organization_member' })
        return repos.map((r) => ({ id: String(r.id), name: r.full_name }))
      } catch (e) {
        throw friendly(e, 'your repositories')
      }
    },

    async pull({ source, token }) {
      const startedAt = new Date().toISOString() // the next pull starts here, so nothing in between is missed
      const since = source.cursor ?? new Date(Date.now() - BACKFILL_DAYS * 24 * 3600 * 1000).toISOString()
      const [owner, repo] = source.name.split('/')
      const ctx = { fullName: source.name, sourceId: source.id }
      const gh = client(token)

      try {
        // newest-updated first; stop paging once we reach things we already have
        const pulls: GhPull[] = []
        for await (const page of gh.paginate.iterator(gh.rest.pulls.list, { owner, repo, state: 'all', sort: 'updated', direction: 'desc', per_page: 100 })) {
          const fresh = (page.data as GhPull[]).filter((p) => p.updated_at > since)
          pulls.push(...fresh)
          if (fresh.length < page.data.length) break
        }

        const issues = (await gh.paginate(gh.rest.issues.listForRepo, { owner, repo, state: 'all', since, per_page: 100 })) as GhIssue[]
        const issueComments = (await gh.paginate(gh.rest.issues.listCommentsForRepo, { owner, repo, since, per_page: 100 })) as GhComment[]
        const reviewComments = (await gh.paginate(gh.rest.pulls.listReviewCommentsForRepo, { owner, repo, since, per_page: 100 })) as GhComment[]

        const reviews: UnifiedEvidence[] = []
        for (const pr of pulls.slice(0, MAX_REVIEWED_PULLS)) {
          const list = (await gh.paginate(gh.rest.pulls.listReviews, { owner, repo, pull_number: pr.number, per_page: 100 })) as GhReview[]
          for (const r of list) if ((r.submitted_at ?? '') > since) reviews.push(...[normalizeReview(r, pr, ctx)].filter((x): x is UnifiedEvidence => x !== null))
        }

        const items = [
          ...pulls.map((p) => normalizePull(p, ctx)),
          ...issues.filter((i) => !i.pull_request).map((i) => normalizeIssue(i, ctx)),
          ...reviews,
          ...reviewComments.map((c) => normalizeReviewComment(c, ctx)),
          ...issueComments.map((c) => normalizeIssueComment(c, ctx)),
        ]
          .filter((x): x is UnifiedEvidence => x !== null)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

        return { items, cursor: startedAt }
      } catch (e) {
        throw friendly(e, source.name)
      }
    },
  }
}

export const githubConnector = createGithubConnector()
