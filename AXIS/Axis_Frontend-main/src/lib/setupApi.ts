import { CORE_URL } from './api/http'

/** Setup talks to the local backend directly (it works before login, and even in mock mode). */
const BASE = CORE_URL ?? 'http://localhost:8000'

export interface SetupField {
  key: string
  label: string
  group: string
  secret: boolean
  required: boolean
  hint: string
  isSet: boolean
  value: string | null
}
export interface SetupStatus {
  fields: SetupField[]
  missingRequired: string[]
  ready: boolean
  restartRequired?: boolean
  saved?: string[]
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BASE}/setup${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new Error(`Cannot reach the backend at ${BASE}. Start it with: uvicorn app.main:app --port 8000`)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { detail?: string }).detail ?? res.statusText)
  return data as T
}

export const setupApi = {
  base: BASE,
  status: () => call<SetupStatus>('GET', '/status'),
  save: (values: Record<string, string>) => call<SetupStatus>('PUT', '/env', { values }),
  generateVaultKey: () => call<SetupStatus>('POST', '/generate-vault-key'),
  checkDatabase: () => call<{ database: boolean }>('GET', '/health'),
}
