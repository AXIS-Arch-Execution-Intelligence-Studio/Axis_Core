import type { Edge } from '@xyflow/react'
import { buildEmptyProjectData, buildProjectData, DEMO_USER, disconnected, seedProjects } from '../../data/seed'
import { clearDevToken, getDevToken } from '../connectors/devTokens'
import type { DocEntry, KnowledgeNode, Project, ProjectData, StageNode, StructuralNode, User } from '../../types'
import { constraintsFromCanvas, mergeCanvasConstraints } from '../constraints'
import { topoOrder } from '../graph'
import { hashHex, uid } from '../util'
import type { AxisApi } from './contract'
import { ApiError } from './http'
import { broker } from './broker'
import { getSession, setSession } from './session'

/* ------------------------------------------------------------------------------------------------
 * In-browser stand-in for the Core backend. It keeps its own database (localStorage), takes time to
 * answer, and rejects bad input the way the real server will — the UI cannot tell the difference.
 * ---------------------------------------------------------------------------------------------- */

type MockUser = User & { password: string }

interface Db {
  users: MockUser[]
  projects: Project[]
  data: Record<string, ProjectData>
  /** evidence ids already ingested, per project (the real backend upserts on (source, externalId)) */
  seen: Record<string, string[]>
}

const KEY = 'axis-mock-db-v3'

const fresh = (): Db => ({
  users: [DEMO_USER],
  projects: seedProjects(),
  data: Object.fromEntries(seedProjects().map((p, i) => [p.id, buildProjectData(i === 0 ? 'primary' : 'secondary')])),
  seen: {},
})

function load(): Db {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw) as Db
  } catch {
    /* fall through to a fresh database */
  }
  return fresh()
}

let db: Db = load()
const persist = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(db))
  } catch {
    /* ignore */
  }
}

const wait = (ms = 140) => new Promise((r) => setTimeout(r, ms))
const copy = <T>(v: T): T => structuredClone(v)

/** Run a handler against the db like a request: latency in, persisted, plain copy out. */
async function call<T>(fn: () => T, ms?: number): Promise<T> {
  await wait(ms)
  const out = fn()
  persist()
  return copy(out)
}

const project = (pid: string): ProjectData => {
  const d = db.data[pid]
  if (!d) throw new ApiError(404, 'Project not found.')
  return d
}
const touch = (pid: string) => {
  const p = db.projects.find((x) => x.id === pid)
  if (p) p.updatedAt = new Date().toISOString()
}
const note = (d: ProjectData, request: string, text: string) =>
  d.audit.unshift({ id: uid('a'), at: new Date().toISOString(), kind: 'system', agent: 'A.X.I.S.', request, note: text })

const cleanNodes = <N extends { id: string; type?: string; position: unknown; data: unknown }>(nodes: N[]) =>
  nodes.map(({ id, type, position, data }) => ({ id, type, position, data })) as unknown as N[]
const cleanEdges = (edges: Edge[]): Edge[] => edges.map(({ id, source, target }) => ({ id, source, target }))

/* ---------- what the backend's LLM would extract ---------- */

type Extracted = Omit<KnowledgeNode, 'id' | 'createdAt' | 'status'>

const DOC_RULES: Omit<Extracted, 'source'>[] = [
  { ref: 'R-', kind: 'requirement', title: 'Public APIs are rate limited per tenant', body: 'Every public endpoint enforces a per-tenant quota. Disabling limits requires an approved exception.', severity: 'medium' },
  { ref: 'C-', kind: 'constraint', title: 'Payload schemas are validated at the boundary', body: 'All inbound requests are validated against the published OpenAPI schema before reaching a service.', severity: 'medium' },
  { ref: 'R-', kind: 'requirement', title: 'Audit events are append-only', body: 'Audit and decision logs are immutable. Updates or deletes against the ledger tables are prohibited.', severity: 'high' },
  { ref: 'D-', kind: 'decision', title: 'Background jobs run on the shared worker pool', body: 'New async work uses the shared queue workers instead of spawning dedicated long-lived processes.', severity: 'low' },
]

/** evidence id → rule found in it */
const EVIDENCE_RULES: Record<string, Omit<Extracted, 'source'>> = {
  'C01BACK:1731060000.000100': { ref: 'D-', kind: 'decision', title: 'Feature flags are mandatory for risky rollouts', body: 'Anything touching the request path ships behind a flag with a documented kill switch.', severity: 'medium' },
  'C01ARCH:1731063600.000200': { ref: 'D-', kind: 'decision', title: 'Use structured JSON logs', body: 'Services emit structured JSON logs with a trace id. Free-form print debugging is not allowed in merged code.', severity: 'low' },
  PR_kwDOAxis241: { ref: 'D-', kind: 'decision', title: 'Database migrations are backwards compatible', body: 'Migrations must be additive for one release so the previous version keeps working during deploy.', severity: 'high' },
}

const newRule = (d: ProjectData, rule: Omit<Extracted, 'source'>, source: KnowledgeNode['source']): KnowledgeNode => ({
  ...rule,
  id: uid('k'),
  ref: `${rule.ref}${100 + d.knowledge.length}`,
  status: 'active',
  source,
  createdAt: new Date().toISOString(),
})

const needUser = (): MockUser => {
  const token = getSession()?.accessToken
  const user = db.users.find((u) => u.email === token)
  if (!user) throw new ApiError(401, 'Your session has expired.')
  return user
}

const strip = ({ password: _password, ...user }: MockUser): User => user

/* ---------- adapter ---------- */

export const mockApi: AxisApi = {
  auth: {
    login: (email, password) =>
      call(() => {
        const user = db.users.find((u) => u.email.toLowerCase() === email.toLowerCase())
        if (!user || user.password !== password) throw new ApiError(401, 'Incorrect email or password entered.')
        const session = { accessToken: user.email }
        setSession(session)
        return session
      }),
    signup: ({ name, email, password }) =>
      call(() => {
        if (password.length < 8) throw new ApiError(422, 'Password must be at least 8 characters long.')
        if (db.users.some((u) => u.email.toLowerCase() === email.toLowerCase())) throw new ApiError(409, 'An account with this email already exists.')
        db.users.push({ name, email, password, role: 'Technical Lead' })
        const session = { accessToken: email }
        setSession(session)
        return session
      }),
    me: () =>
      call(() => {
        const token = getSession()?.accessToken
        const user = db.users.find((u) => u.email === token)
        return user ? strip(user) : null
      }, 60),
    logout: () => call(() => setSession(null), 40),
  },

  projects: {
    list: () => call(() => (needUser(), [...db.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))),
    create: ({ name, description }) =>
      call(() => {
        needUser()
        if (db.projects.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new ApiError(409, 'A project with this name already exists.')
        const p: Project = { id: `p-${uid('x').slice(2)}`, name, description: description || 'No description.', updatedAt: new Date().toISOString() }
        db.projects.unshift(p)
        db.data[p.id] = buildEmptyProjectData()
        return p
      }),
    update: (id, patch) =>
      call(() => {
        const p = db.projects.find((x) => x.id === id)
        if (!p) throw new ApiError(404, 'Project not found.')
        if (patch.name && db.projects.some((x) => x.id !== id && x.name.toLowerCase() === patch.name!.toLowerCase())) throw new ApiError(409, 'Another project already uses this name.')
        Object.assign(p, patch, { updatedAt: new Date().toISOString() })
        return p
      }),
    remove: (id) =>
      call(() => {
        db.projects = db.projects.filter((p) => p.id !== id)
        delete db.data[id]
      }),
  },

  structural: {
    get: (pid) => call(() => project(pid).structural),
    save: (pid, doc) =>
      call(() => {
        const d = project(pid)
        const names = doc.nodes.map((n) => n.data.label.trim().toLowerCase())
        if (names.some((n) => !n)) throw new ApiError(422, 'Every component must have a name.')
        if (new Set(names).size !== names.length) throw new ApiError(422, 'Component names must be unique.')

        const nodes = cleanNodes(doc.nodes) as StructuralNode[]
        const edges = cleanEdges(doc.edges)
        const version = d.structural.version + 1
        const merged = mergeCanvasConstraints(d.knowledge, constraintsFromCanvas(nodes, edges, version))
        d.knowledge = merged.next
        d.structural = {
          nodes,
          edges,
          version,
          history: [
            { version, at: new Date().toISOString(), summary: `${nodes.length} nodes, ${edges.length} links — ${merged.added} new / ${merged.superseded} superseded rules` },
            ...d.structural.history,
          ],
        }
        note(d, `Structural canvas saved as v${version}`, `${merged.added} rules generated, ${merged.superseded} superseded.`)
        touch(pid)
        return { version, added: merged.added, superseded: merged.superseded }
      }, 300),
  },

  dev: {
    get: (pid) => call(() => project(pid).dev),
    save: (pid, doc) =>
      call(() => {
        const d = project(pid)
        if (doc.nodes.some((n) => !n.data.title.trim())) throw new ApiError(422, 'Every stage must have a name.')
        if (topoOrder(doc.nodes.map((n) => n.id), doc.edges).length < doc.nodes.length) throw new ApiError(422, 'The development order cannot contain a cycle.')
        d.dev = { nodes: cleanNodes(doc.nodes) as StageNode[], edges: cleanEdges(doc.edges) }
        note(d, 'Development flow saved', `${doc.nodes.length} stages, ${doc.edges.length} dependencies.`)
        touch(pid)
      }, 250),
  },

  docs: {
    list: (pid) => call(() => project(pid).docs),
    upload: (pid, file) =>
      call(() => {
        const d = project(pid)
        const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
        if (!['pdf', 'docx', 'md'].includes(ext)) throw new ApiError(415, 'Only PDF, DOCX and MD files are supported.')
        if (file.size > 50 * 1024 * 1024) throw new ApiError(413, 'The document exceeds the maximum allowed size.')

        const sizeLabel = file.size > 1024 * 1024 ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`
        const doc: DocEntry = { id: uid('d'), name: file.name, sizeLabel, uploadedAt: new Date().toISOString(), status: 'Processing', extracted: 0 }
        d.docs.unshift(doc)
        touch(pid)

        // chunking → extraction → embedding happens behind the backend; the UI polls until it is done
        setTimeout(() => {
          const live = db.data[pid]
          const row = live?.docs.find((x) => x.id === doc.id)
          if (!live || !row) return
          const start = parseInt(hashHex(file.name, 2), 16) % DOC_RULES.length
          const picks = [DOC_RULES[start], DOC_RULES[(start + 1) % DOC_RULES.length]]
          const base = live.knowledge.length
          const nodes = picks.map((rule, i) => ({
            ...newRule(live, rule, { type: 'document', label: file.name, detail: `§${i + 2}.${i + 1}` }),
            ref: `${rule.ref}${100 + base + i}`,
          }))
          row.status = 'Indexed'
          row.extracted = nodes.length
          live.knowledge.unshift(...nodes)
          note(live, `Indexed ${file.name}`, `${nodes.length} rules extracted: ${nodes.map((n) => n.ref).join(', ')}`)
          persist()
        }, 2200)
        return doc
      }, 400),
    remove: (pid, docId) =>
      call(() => {
        const d = project(pid)
        const doc = d.docs.find((x) => x.id === docId)
        d.docs = d.docs.filter((x) => x.id !== docId)
        if (doc) d.knowledge = d.knowledge.filter((k) => !(k.source.type === 'document' && k.source.label === doc.name))
      }),
  },

  rules: {
    list: (pid) => call(() => project(pid).knowledge),
  },

  integrations: {
    get: (pid) => call(() => project(pid).integrations),
    // with the sign-in helper running this is the real Slack / GitHub page; otherwise a local stand-in
    authorizeUrl: (pid, provider) => (broker ? broker.authorizeUrl(pid, provider) : call(() => `/oauth/mock/${provider}`, 60)),
    signInCompleted: async (pid, provider, state) => (broker ? broker.signInCompleted(pid, provider, state).catch(() => false) : false),
    connect: (pid, provider, { account, sources }) =>
      call(() => {
        const prev = project(pid).integrations[provider]
        const integ = {
          connected: true,
          account,
          sources: sources.map((s) => {
            const kept = prev.sources.find((x) => x.id === s.id)
            return { id: s.id, name: s.name, active: kept?.active ?? true, cursor: kept?.cursor ?? null }
          }),
          lastSync: prev.lastSync ?? new Date().toISOString(),
        }
        project(pid).integrations[provider] = integ
        return integ
      }),
    setSourceActive: (pid, provider, sourceId, active) =>
      call(() => {
        const s = project(pid).integrations[provider].sources.find((x) => x.id === sourceId)
        if (s) s.active = active
      }, 60),
    disconnect: async (pid, provider) => {
      await broker?.revoke(pid, provider).catch(() => undefined) // forget (and revoke) the stored token
      return call(() => {
        project(pid).integrations[provider] = disconnected()
        clearDevToken(provider)
      })
    },
    leaseToken: async (pid, provider) => {
      if (broker) {
        try {
          return await broker.lease(pid, provider)
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 404)) throw e // 404 = nothing stored: use sample data below
        }
      }
      return call(() => ({ token: getDevToken(provider) ?? `mock-${uid('t')}`, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() }), 60)
    },
    ingest: (pid, batch) =>
      call(() => {
        const d = project(pid)
        const integ = d.integrations[batch.provider]
        if (!integ.connected) throw new ApiError(409, 'This integration is not connected.')
        const seen = new Set(db.seen[pid] ?? [])

        let duplicates = 0
        const created: KnowledgeNode[] = []
        for (const item of batch.items) {
          const key = `${item.provider}:${item.externalId}`
          if (seen.has(key)) {
            duplicates++
            continue
          }
          seen.add(key)
          const rule = EVIDENCE_RULES[item.externalId]
          if (rule) created.push(newRule(d, rule, { type: batch.provider, label: batch.source.name, detail: `${item.author?.handle ? `@${item.author.handle} · ` : ''}${item.evidenceType.replace('_', ' ')}` }))
        }
        db.seen[pid] = [...seen]

        const src = integ.sources.find((s) => s.id === batch.source.externalId)
        if (src) src.cursor = batch.cursor
        integ.lastSync = batch.fetchedAt
        if (created.length) {
          d.knowledge.unshift(...created)
          note(d, `${batch.provider === 'slack' ? 'Slack' : 'GitHub'} sync`, `New rule: ${created.map((c) => c.title).join('; ')}`)
          touch(pid)
        }
        return { accepted: batch.items.length - duplicates, duplicates, newRules: created.map((c) => c.title) }
      }, 500),
  },

  keys: {
    list: (pid) => call(() => project(pid).keys),
    create: (pid, label) =>
      call(() => {
        const d = project(pid)
        if (d.keys.filter((k) => k.status === 'active').length >= 10) throw new ApiError(422, 'Revoke an existing key before generating a new one.')
        const secret = `axis_live_${hashHex(uid('k') + Date.now(), 24)}`
        const key = { id: uid('k'), label, prefix: 'axis_live_', last4: secret.slice(-4), lastUsed: null, createdAt: new Date().toISOString(), status: 'active' as const }
        d.keys.unshift(key)
        return { key, secret }
      }),
    revoke: (pid, keyId) =>
      call(() => {
        const k = project(pid).keys.find((x) => x.id === keyId)
        if (k) k.status = 'revoked'
      }),
  },

  audit: {
    list: () =>
      call(() =>
        db.projects
          .flatMap((p) => (db.data[p.id]?.audit ?? []).map((a) => ({ ...a, projectId: p.id, projectName: p.name })))
          .sort((a, b) => b.at.localeCompare(a.at)),
      ),
  },
}
