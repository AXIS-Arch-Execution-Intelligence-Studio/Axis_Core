import type { Platform } from '../../types'
import type { UnifiedEvidence } from '../unified/schema'

/**
 * Recorded-style sample activity the mock connectors "pull". Real connectors return the same shape
 * from Slack / GitHub, so everything downstream (batching, ingest, rules) is exercised as it will be.
 */
export interface Fixture {
  sourceName: string
  item: UnifiedEvidence
}

const at = (minsAgo: number) => new Date(Date.now() - minsAgo * 60_000).toISOString()

export const FIXTURES: Record<Platform, Fixture[]> = {
  slack: [
    {
      sourceName: '#backend',
      item: {
        provider: 'slack',
        sourceExternalId: 'C01BACK',
        externalId: 'C01BACK:1731060000.000100',
        evidenceType: 'message',
        author: { externalId: 'U01PRIYA', name: 'Priya Nair', handle: 'priya.nair' },
        content: 'Agreed — anything on the request path ships behind a feature flag with a documented kill switch. No exceptions.',
        url: 'https://acme-eng.slack.com/archives/C01BACK/p1731060000000100',
        itemStatus: 'active',
        parentExternalId: null,
        createdAt: at(12),
        updatedAt: null,
        meta: {},
      },
    },
    {
      sourceName: '#arch-decisions',
      item: {
        provider: 'slack',
        sourceExternalId: 'C01ARCH',
        externalId: 'C01ARCH:1731063600.000200',
        evidenceType: 'message',
        author: { externalId: 'U01MARCUS', name: 'Marcus Tran', handle: 'marcus.tran' },
        content: 'Decision: services emit structured JSON logs with a trace id. No free-form print debugging in merged code.',
        url: 'https://acme-eng.slack.com/archives/C01ARCH/p1731063600000200',
        itemStatus: 'active',
        parentExternalId: null,
        createdAt: at(8),
        updatedAt: null,
        meta: {},
      },
    },
  ],
  github: [
    {
      sourceName: 'acme/syntropy-core',
      item: {
        provider: 'github',
        sourceExternalId: 'R_syntropy-core',
        externalId: 'PR_kwDOAxis241',
        evidenceType: 'pull_request',
        author: { externalId: 'MDQ6VXNlcjE=', name: 'Priya Nair', handle: 'priya-nair' },
        content: 'Migrations must be additive for one release so the previous version keeps working during deploy.',
        url: 'https://github.com/acme/syntropy-core/pull/241',
        itemStatus: 'merged',
        parentExternalId: null,
        createdAt: at(30),
        updatedAt: at(10),
        meta: { number: 241, labels: ['architecture'] },
      },
    },
  ],
}
