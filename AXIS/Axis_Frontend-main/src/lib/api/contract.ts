import type {
  ApiKey,
  AuditRow,
  DevDoc,
  DocEntry,
  Integration,
  Integrations,
  KnowledgeNode,
  Platform,
  Project,
  SaveStructuralResult,
  SourceOption,
  StageNode,
  StructuralDoc,
  StructuralNode,
  User,
} from '../../types'
import type { IngestBatch, IngestResult } from '../unified/schema'
import type { Edge } from '@xyflow/react'
import type { Session } from './session'

/**
 * Everything the UI needs from the Core backend. There are two adapters:
 *   mockApi — in-browser, seeded data (default)
 *   httpApi — talks to VITE_CORE_API_URL; the paths in httpApi.ts are the contract to agree with the Core team
 * Screens never import either directly; they use the hooks in src/features.
 */
export interface AxisApi {
  auth: {
    login(email: string, password: string): Promise<Session>
    signup(input: { name: string; email: string; password: string }): Promise<Session>
    /** null when there is no valid session */
    me(): Promise<User | null>
    logout(): Promise<void>
  }
  projects: {
    list(): Promise<Project[]>
    create(input: { name: string; description: string }): Promise<Project>
    update(id: string, patch: { name?: string; description?: string }): Promise<Project>
    remove(id: string): Promise<void>
  }
  structural: {
    get(pid: string): Promise<StructuralDoc>
    save(pid: string, doc: { nodes: StructuralNode[]; edges: Edge[] }): Promise<SaveStructuralResult>
  }
  dev: {
    get(pid: string): Promise<DevDoc>
    /** rejects with 422 when the stages contain a cycle or a stage has no name */
    save(pid: string, doc: { nodes: StageNode[]; edges: Edge[] }): Promise<void>
  }
  docs: {
    list(pid: string): Promise<DocEntry[]>
    upload(pid: string, file: File): Promise<DocEntry>
    remove(pid: string, docId: string): Promise<void>
  }
  rules: {
    list(pid: string): Promise<KnowledgeNode[]>
  }
  integrations: {
    get(pid: string): Promise<Integrations>
    /** URL to open in the consent popup */
    authorizeUrl(pid: string, provider: Platform): Promise<string>
    /** did the sign-in attempt identified by `state` (taken from the authorize address) finish successfully? Not "is an old token stored". */
    signInCompleted(pid: string, provider: Platform, state: string): Promise<boolean>
    /** save (or change) which channels / repositories are monitored; sources not listed are dropped, kept ones keep their cursor */
    connect(pid: string, provider: Platform, input: { account: string; sources: SourceOption[] }): Promise<Integration>
    setSourceActive(pid: string, provider: Platform, sourceId: string, active: boolean): Promise<void>
    disconnect(pid: string, provider: Platform): Promise<void>
    /** short-lived provider token for the frontend connectors; never stored */
    leaseToken(pid: string, provider: Platform): Promise<{ token: string; expiresAt: string }>
    /** send normalized evidence; idempotent on (source, externalId) */
    ingest(pid: string, batch: IngestBatch): Promise<IngestResult>
  }
  keys: {
    list(pid: string): Promise<ApiKey[]>
    /** the secret is returned once and never again */
    create(pid: string, label: string): Promise<{ key: ApiKey; secret: string }>
    revoke(pid: string, keyId: string): Promise<void>
  }
  audit: {
    list(): Promise<AuditRow[]>
  }
}
