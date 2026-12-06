import type { Platform } from '../../types'
import { mockConnector } from './mock'
import type { Connector } from './types'

/** The mock backend hands out tokens that start with "mock-"; those get sample data instead of real calls. */
export const isMockToken = (token: string) => token.startsWith('mock-')

/** Real connectors (and the Slack / GitHub SDKs behind them) are only downloaded when a real token is used. */
export async function connectorFor(provider: Platform, token: string): Promise<Connector> {
  if (isMockToken(token)) return mockConnector(provider)
  return provider === 'slack' ? (await import('./slack/connector')).slackConnector : (await import('./github/connector')).githubConnector
}
