import http from 'node:http'
import type { AddressInfo } from 'node:net'

export interface Call {
  method: string
  path: string
  params: Record<string, string>
  token: string
}

export interface Reply {
  status?: number
  headers?: Record<string, string>
  body: unknown
}

/**
 * A tiny HTTP server that stands in for Slack's or GitHub's API in tests. The real client libraries talk to
 * it over real HTTP, so pagination, form encoding, auth headers and error handling are all exercised.
 */
export async function startFakeApi(handler: (call: Call, origin: string) => Reply) {
  const calls: Call[] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x')
      const raw = Buffer.concat(chunks).toString()
      const params: Record<string, string> = Object.fromEntries(url.searchParams)
      if (raw) {
        if ((req.headers['content-type'] ?? '').includes('json')) Object.assign(params, JSON.parse(raw))
        else Object.assign(params, Object.fromEntries(new URLSearchParams(raw)))
      }
      const call: Call = { method: req.method ?? 'GET', path: url.pathname, params, token: (req.headers.authorization ?? '').replace(/^(Bearer|token) /i, '') }
      calls.push(call)
      const reply = handler(call, origin())
      res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json', ...reply.headers })
      res.end(JSON.stringify(reply.body))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const origin = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url: origin(), calls, close: () => new Promise<void>((r) => server.close(() => r())) }
}
