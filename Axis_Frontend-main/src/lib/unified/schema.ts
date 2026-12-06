import { z } from 'zod'

/**
 * The one shape every knowledge source is converted into before it leaves the frontend.
 * Mirrors report tables 4.17–4.19 (Integration, Source, Evidence). Embeddings are made behind Core.
 */

export const providerSchema = z.enum(['slack', 'github'])
export type Provider = z.infer<typeof providerSchema>

export const unifiedSourceSchema = z.object({
  provider: providerSchema,
  externalId: z.string().min(1), // Slack channel id / GitHub repo id
  kind: z.enum(['slack_channel', 'github_repo']),
  name: z.string().min(1), // "#arch-decisions" / "acme/syntropy-core"
  isActive: z.boolean(),
  lastSyncedAt: z.string().nullable(),
})
export type UnifiedSource = z.infer<typeof unifiedSourceSchema>

export const evidenceTypeSchema = z.enum([
  'message',
  'thread_reply',
  'pull_request',
  'pr_review',
  'pr_comment',
  'issue',
  'issue_comment',
])

export const unifiedEvidenceSchema = z.object({
  provider: providerSchema,
  sourceExternalId: z.string().min(1),
  externalId: z.string().min(1), // idempotency key: Slack "channel:ts" / GitHub node_id
  evidenceType: evidenceTypeSchema,
  author: z.object({ externalId: z.string(), name: z.string(), handle: z.string().optional() }).nullable(),
  content: z.string(), // plain text, markup stripped
  url: z.string().nullable(), // permalink to the original
  itemStatus: z.enum(['active', 'open', 'closed', 'merged', 'edited', 'deleted']),
  parentExternalId: z.string().nullable(), // thread / PR / issue
  createdAt: z.string(),
  updatedAt: z.string().nullable(),
  meta: z.record(z.string(), z.unknown()),
})
export type UnifiedEvidence = z.infer<typeof unifiedEvidenceSchema>

export const ingestBatchSchema = z.object({
  provider: providerSchema,
  source: unifiedSourceSchema,
  items: z.array(unifiedEvidenceSchema),
  cursor: z.string().nullable(), // resume point for the next pull
  fetchedAt: z.string(),
})
export type IngestBatch = z.infer<typeof ingestBatchSchema>

export interface IngestResult {
  accepted: number
  duplicates: number
  /** titles of rules the backend extracted from this batch */
  newRules: string[]
}
