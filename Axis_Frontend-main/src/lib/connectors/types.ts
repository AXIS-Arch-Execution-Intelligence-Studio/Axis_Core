import type { IntegrationSource, Platform, SourceOption } from '../../types'
import type { UnifiedEvidence } from '../unified/schema'

export interface PullResult {
  /** new items since the source's cursor, already normalized */
  items: UnifiedEvidence[]
  /** resume point for the next pull (null = unchanged) */
  cursor: string | null
}

/**
 * One per knowledge source. A connector talks to Slack / GitHub with a short-lived token and returns
 * UnifiedEvidence — nothing provider-specific leaves this module. Failures throw ConnectorError.
 */
export interface Connector {
  provider: Platform
  /** whose token this is — shown as the connected account, and a cheap check that the token works */
  identify(token: string): Promise<{ account: string }>
  /** channels / repositories the user can choose to monitor */
  listSources(token: string): Promise<SourceOption[]>
  pull(args: { source: IntegrationSource; token: string }): Promise<PullResult>
}
