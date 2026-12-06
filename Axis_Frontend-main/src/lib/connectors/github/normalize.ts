import type { UnifiedEvidence } from '../../unified/schema'

/** The parts of GitHub's REST objects we read. */
interface GhUser {
  id: number
  login: string
  type?: string
}
interface GhLabel {
  name?: string
}
export interface GhPull {
  node_id: string
  number: number
  title: string
  body: string | null
  html_url: string
  state: string
  merged_at: string | null
  draft?: boolean
  created_at: string
  updated_at: string
  user: GhUser | null
  labels?: GhLabel[]
}
export interface GhIssue extends Omit<GhPull, 'merged_at' | 'draft'> {
  pull_request?: unknown
}
export interface GhReview {
  node_id: string
  body: string | null
  state: string
  html_url: string
  submitted_at?: string | null
  user: GhUser | null
}
export interface GhComment {
  node_id: string
  body: string
  html_url: string
  created_at: string
  updated_at: string
  user: GhUser | null
  path?: string
  pull_request_url?: string
  issue_url?: string
}

export interface GhRepoCtx {
  /** "owner/name" */
  fullName: string
  /** the source id sent to the backend (GitHub's numeric repo id) */
  sourceId: string
}

const author = (u: GhUser | null) => (u ? { externalId: String(u.id), name: u.login, handle: u.login } : null)
const isBot = (u: GhUser | null) => u?.type === 'Bot' || /\[bot\]$/.test(u?.login ?? '')
/** Children point at "owner/name#number" so the backend can join them to the pull request / issue. */
const parentOf = (repo: GhRepoCtx, number: number) => `${repo.fullName}#${number}`
const numberFromUrl = (url?: string) => Number(url?.match(/\/(\d+)$/)?.[1] ?? 0)
const text = (...parts: (string | null | undefined)[]) => parts.filter((p) => p && p.trim()).join('\n\n').trim()

const base = (repo: GhRepoCtx) => ({ provider: 'github' as const, sourceExternalId: repo.sourceId })

export function normalizePull(pr: GhPull, repo: GhRepoCtx): UnifiedEvidence {
  return {
    ...base(repo),
    externalId: pr.node_id,
    evidenceType: 'pull_request',
    author: author(pr.user),
    content: text(pr.title, pr.body),
    url: pr.html_url,
    itemStatus: pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : 'open',
    parentExternalId: null,
    createdAt: pr.created_at,
    updatedAt: pr.updated_at,
    meta: { repo: repo.fullName, number: pr.number, draft: pr.draft ?? false, labels: (pr.labels ?? []).map((l) => l.name).filter(Boolean) },
  }
}

export function normalizeIssue(issue: GhIssue, repo: GhRepoCtx): UnifiedEvidence {
  return {
    ...base(repo),
    externalId: issue.node_id,
    evidenceType: 'issue',
    author: author(issue.user),
    content: text(issue.title, issue.body),
    url: issue.html_url,
    itemStatus: issue.state === 'closed' ? 'closed' : 'open',
    parentExternalId: null,
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    meta: { repo: repo.fullName, number: issue.number, labels: (issue.labels ?? []).map((l) => l.name).filter(Boolean) },
  }
}

/** A review with no text (a bare approval) carries nothing to extract, so it is skipped. */
export function normalizeReview(review: GhReview, pr: Pick<GhPull, 'number'>, repo: GhRepoCtx): UnifiedEvidence | null {
  if (!review.body?.trim() || isBot(review.user)) return null
  return {
    ...base(repo),
    externalId: review.node_id,
    evidenceType: 'pr_review',
    author: author(review.user),
    content: review.body.trim(),
    url: review.html_url,
    itemStatus: 'active',
    parentExternalId: parentOf(repo, pr.number),
    createdAt: review.submitted_at ?? new Date(0).toISOString(),
    updatedAt: null,
    meta: { repo: repo.fullName, number: pr.number, state: review.state },
  }
}

/** Inline comment on a pull request's diff. */
export function normalizeReviewComment(c: GhComment, repo: GhRepoCtx): UnifiedEvidence | null {
  if (!c.body.trim() || isBot(c.user)) return null
  const number = numberFromUrl(c.pull_request_url)
  return {
    ...base(repo),
    externalId: c.node_id,
    evidenceType: 'pr_comment',
    author: author(c.user),
    content: c.body.trim(),
    url: c.html_url,
    itemStatus: c.updated_at !== c.created_at ? 'edited' : 'active',
    parentExternalId: parentOf(repo, number),
    createdAt: c.created_at,
    updatedAt: c.updated_at !== c.created_at ? c.updated_at : null,
    meta: { repo: repo.fullName, number, path: c.path ?? null },
  }
}

/** Conversation comment on an issue or on a pull request's main thread. */
export function normalizeIssueComment(c: GhComment, repo: GhRepoCtx): UnifiedEvidence | null {
  if (!c.body.trim() || isBot(c.user)) return null
  const number = numberFromUrl(c.issue_url)
  return {
    ...base(repo),
    externalId: c.node_id,
    evidenceType: 'issue_comment',
    author: author(c.user),
    content: c.body.trim(),
    url: c.html_url,
    itemStatus: c.updated_at !== c.created_at ? 'edited' : 'active',
    parentExternalId: parentOf(repo, number),
    createdAt: c.created_at,
    updatedAt: c.updated_at !== c.created_at ? c.updated_at : null,
    meta: { repo: repo.fullName, number },
  }
}
