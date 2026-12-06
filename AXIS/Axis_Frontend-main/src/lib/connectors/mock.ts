import { PROVIDER_OPTIONS } from '../../data/seed'
import type { Platform } from '../../types'
import { FIXTURES } from './mockFixtures'
import type { Connector } from './types'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Sample data for the mock backend: one new item per pull, tracking progress in the cursor. */
export const mockConnector = (provider: Platform): Connector => ({
  provider,
  async identify() {
    await wait(200)
    return { account: PROVIDER_OPTIONS[provider].account }
  },
  async listSources() {
    await wait(300)
    return PROVIDER_OPTIONS[provider].sources
  },
  async pull({ source }) {
    await wait(400)
    const all = FIXTURES[provider].filter((f) => f.sourceName === source.name)
    const done = Number(source.cursor ?? 0)
    const next = all.slice(done, done + 1)
    return { items: next.map((f) => f.item), cursor: next.length ? String(done + next.length) : source.cursor }
  },
})
