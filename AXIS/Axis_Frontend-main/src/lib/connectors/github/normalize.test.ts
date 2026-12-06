import { describe, expect, it } from 'vitest'
import { unifiedEvidenceSchema } from '../../unified/schema'
import { normalizeIssue, normalizeIssueComment, normalizePull, normalizeReview, normalizeReviewComment, type GhComment, type GhPull } from './normalize'

const repo = { fullName: 'acme/syntropy-core', sourceId: '9001' }
const priya = { id: 7, login: 'priya-nair', type: 'User' }
const bot = { id: 8, login: 'dependabot[bot]', type: 'Bot' }

const pull = (over: Partial<GhPull> = {}): GhPull => ({
  node_id: 'PR_1',
  number: 241,
  title: 'Make migrations backwards compatible',
  body: 'Additive for one release.',
  html_url: 'https://github.com/acme/syntropy-core/pull/241',
  state: 'open',
  merged_at: null,
  created_at: '2024-11-01T10:00:00Z',
  updated_at: '2024-11-02T10:00:00Z',
  user: priya,
  labels: [{ name: 'architecture' }],
  ...over,
})

describe('normalizePull', () => {
  it('maps a pull request to valid unified evidence', () => {
    const e = normalizePull(pull(), repo)
    expect(unifiedEvidenceSchema.safeParse(e).success).toBe(true)
    expect(e).toMatchObject({
      provider: 'github',
      sourceExternalId: '9001',
      externalId: 'PR_1',
      evidenceType: 'pull_request',
      author: { externalId: '7', name: 'priya-nair', handle: 'priya-nair' },
      content: 'Make migrations backwards compatible\n\nAdditive for one release.',
      itemStatus: 'open',
      parentExternalId: null,
      meta: { repo: 'acme/syntropy-core', number: 241, labels: ['architecture'] },
    })
  })

  it('reports merged, closed and open states', () => {
    expect(normalizePull(pull({ state: 'closed', merged_at: '2024-11-03T00:00:00Z' }), repo).itemStatus).toBe('merged')
    expect(normalizePull(pull({ state: 'closed' }), repo).itemStatus).toBe('closed')
    expect(normalizePull(pull(), repo).itemStatus).toBe('open')
  })

  it('copes with an empty description', () => {
    expect(normalizePull(pull({ body: null }), repo).content).toBe('Make migrations backwards compatible')
  })
})

describe('normalizeIssue', () => {
  it('maps an issue', () => {
    const { merged_at: _m, draft: _d, ...rest } = pull()
    const e = normalizeIssue({ ...rest, node_id: 'I_1', number: 12, state: 'closed' }, repo)
    expect(e).toMatchObject({ externalId: 'I_1', evidenceType: 'issue', itemStatus: 'closed' })
  })
})

describe('reviews and comments', () => {
  const comment = (over: Partial<GhComment> = {}): GhComment => ({
    node_id: 'C_1',
    body: 'Why not use the gateway?',
    html_url: 'https://github.com/x',
    created_at: '2024-11-02T10:00:00Z',
    updated_at: '2024-11-02T10:00:00Z',
    user: priya,
    pull_request_url: 'https://api.github.com/repos/acme/syntropy-core/pulls/241',
    issue_url: 'https://api.github.com/repos/acme/syntropy-core/issues/241',
    path: 'src/db.ts',
    ...over,
  })

  it('points comments at the pull request or issue they belong to', () => {
    expect(normalizeReviewComment(comment(), repo)).toMatchObject({ evidenceType: 'pr_comment', parentExternalId: 'acme/syntropy-core#241', meta: { path: 'src/db.ts' } })
    expect(normalizeIssueComment(comment(), repo)).toMatchObject({ evidenceType: 'issue_comment', parentExternalId: 'acme/syntropy-core#241' })
  })

  it('marks an edited comment', () => {
    const e = normalizeIssueComment(comment({ updated_at: '2024-11-03T00:00:00Z' }), repo)!
    expect(e.itemStatus).toBe('edited')
    expect(e.updatedAt).toBe('2024-11-03T00:00:00Z')
  })

  it('skips bots and empty comments', () => {
    expect(normalizeIssueComment(comment({ user: bot }), repo)).toBeNull()
    expect(normalizeReviewComment(comment({ body: '  ' }), repo)).toBeNull()
  })

  it('keeps a review that says something and skips a bare approval', () => {
    const base = { node_id: 'R_1', state: 'CHANGES_REQUESTED', html_url: 'https://github.com/r', submitted_at: '2024-11-02T12:00:00Z', user: priya }
    expect(normalizeReview({ ...base, body: 'Please add a rollback plan.' }, { number: 241 }, repo)).toMatchObject({
      evidenceType: 'pr_review',
      parentExternalId: 'acme/syntropy-core#241',
      meta: { state: 'CHANGES_REQUESTED' },
    })
    expect(normalizeReview({ ...base, body: '' }, { number: 241 }, repo)).toBeNull()
  })
})
