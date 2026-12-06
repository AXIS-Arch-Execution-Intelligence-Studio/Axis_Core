import type { ApiKey, DocEntry, Integration, Integrations, Project } from '../../types'
import type { AxisApi } from './contract'
import { ApiError, request } from './http'
import { setSession, type Session } from './session'

const p = (pid: string) => `/projects/${pid}`
const i = (pid: string, provider: string) => `${p(pid)}/integrations/${provider}`

/**
 * Proposed Core contract (agree these paths with the backend team).
 * Auth wraps Supabase on the server; the frontend only ever holds Core's session token.
 */
export const httpApi: AxisApi = {
  auth: {
    login: async (email, password) => {
      const s = await request<Session>('POST', '/auth/login', { body: { email, password }, auth: false }).catch((e) => {
        throw e instanceof ApiError && (e.status === 401 || e.status === 400) ? new ApiError(401, 'Incorrect email or password entered.') : e
      })
      setSession(s)
      return s
    },
    signup: async (input) => {
      const s = await request<Session>('POST', '/auth/signup', { body: input, auth: false }).catch((e) => {
        throw e instanceof ApiError && e.status === 409 ? new ApiError(409, 'An account with this email already exists.') : e
      })
      setSession(s)
      return s
    },
    me: async () => {
      try {
        return await request('GET', '/auth/me')
      } catch (e) {
        if ((e as { status?: number }).status === 401) return null
        throw e
      }
    },
    logout: async () => {
      try {
        await request('POST', '/auth/logout')
      } finally {
        setSession(null)
      }
    },
  },
  projects: {
    list: () => request<Project[]>('GET', '/projects'),
    create: (input) => request('POST', '/projects', { body: input }),
    update: (id, patch) => request('PATCH', p(id), { body: patch }),
    remove: (id) => request('DELETE', p(id)),
  },
  structural: {
    get: (pid) => request('GET', `${p(pid)}/structural`),
    save: (pid, doc) => request('PUT', `${p(pid)}/structural`, { body: doc }),
  },
  dev: {
    get: (pid) => request('GET', `${p(pid)}/dev`),
    save: (pid, doc) => request('PUT', `${p(pid)}/dev`, { body: doc }),
  },
  docs: {
    list: (pid) => request<DocEntry[]>('GET', `${p(pid)}/docs`),
    upload: (pid, file) => {
      const form = new FormData()
      form.append('file', file)
      return request('POST', `${p(pid)}/docs`, { form, timeoutMs: 120_000 })
    },
    remove: (pid, docId) => request('DELETE', `${p(pid)}/docs/${docId}`),
  },
  rules: {
    list: (pid) => request('GET', `${p(pid)}/rules`),
  },
  integrations: {
    get: (pid) => request<Integrations>('GET', `${p(pid)}/integrations`),
    signInCompleted: async (pid, provider, state) => (await request<{ completed: boolean }>('GET', `${i(pid, provider)}/status?state=${encodeURIComponent(state)}`)).completed,
    authorizeUrl: async (pid, provider) => (await request<{ url: string }>('GET', `${i(pid, provider)}/authorize`)).url,
    connect: (pid, provider, input) => request<Integration>('PUT', i(pid, provider), { body: input }),
    setSourceActive: (pid, provider, sourceId, active) => request('PATCH', `${i(pid, provider)}/sources/${sourceId}`, { body: { active } }),
    disconnect: (pid, provider) => request('DELETE', i(pid, provider)),
    leaseToken: (pid, provider) => request('POST', `${i(pid, provider)}/token-lease`),
    ingest: (pid, batch) => request('POST', `${p(pid)}/ingest`, { body: batch, timeoutMs: 60_000 }),
  },
  keys: {
    list: (pid) => request<ApiKey[]>('GET', `${p(pid)}/keys`),
    create: (pid, label) => request('POST', `${p(pid)}/keys`, { body: { label } }),
    revoke: (pid, keyId) => request('POST', `${p(pid)}/keys/${keyId}/revoke`),
  },
  audit: {
    list: () => request('GET', '/audit'),
  },
}
