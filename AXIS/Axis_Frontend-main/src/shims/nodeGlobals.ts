// `@slack/web-api` expects two Node globals: `process` (read for its User-Agent string) and `Buffer`
// (only `isBuffer`, always false for our string parameters, and `from` for gzip responses we never request).
// Import this before the SDK — ES modules evaluate their imports in order.
const g = globalThis as unknown as { process?: unknown; Buffer?: unknown }
g.process ??= { title: 'axis', version: 'v20.0.0', env: {}, platform: 'browser' }
g.Buffer ??= { isBuffer: () => false, from: (data: ArrayBuffer) => new Uint8Array(data) }
export {}
