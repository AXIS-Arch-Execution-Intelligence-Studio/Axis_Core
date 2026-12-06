import type { Edge, Node } from '@xyflow/react'
import type { Provider } from './lib/unified/schema'

export type { Provider }
/** Kept as an alias: "platform" is how the UI talks about a connected tool. */
export type Platform = Provider

export interface User {
  name: string
  email: string
  role: 'Technical Lead' | 'Project Manager'
}

export interface Project {
  id: string
  name: string
  description: string
  updatedAt: string
}

/* ---------- Structural canvas ---------- */

export type NodeKind = 'frontend' | 'gateway' | 'service' | 'auth' | 'database'

export interface StructuralData extends Record<string, unknown> {
  label: string
  kind: NodeKind
  props: [string, string][]
}

export type StructuralNode = Node<StructuralData, 'structural'>

export interface VersionEntry {
  version: number
  at: string
  summary: string
}

export interface StructuralDoc {
  nodes: StructuralNode[]
  edges: Edge[]
  version: number
  history: VersionEntry[]
}

export interface SaveStructuralResult {
  version: number
  added: number
  superseded: number
}

/* ---------- Developmental canvas ---------- */

export type StageStatus = 'Deployed' | 'Validated' | 'In Progress' | 'Queued'

export interface StageData extends Record<string, unknown> {
  title: string
  description: string
  status: StageStatus
  /** optional goal for the stage, e.g. "Latency < 14ms" */
  target?: string
  /** optional release tag, e.g. "v1.12.0" */
  release?: string
}

export type StageNode = Node<StageData, 'stage'>

export interface DevDoc {
  nodes: StageNode[]
  edges: Edge[]
}

/* ---------- Knowledge ---------- */

export type KnowledgeKind = 'constraint' | 'decision' | 'requirement'
export type Severity = 'high' | 'medium' | 'low'

export interface SourceRef {
  type: Platform | 'document' | 'canvas'
  label: string
  detail: string
}

export interface KnowledgeNode {
  id: string
  ref: string
  kind: KnowledgeKind
  title: string
  body: string
  status: 'active' | 'superseded'
  severity: Severity
  source: SourceRef
  supersedes?: string
  createdAt: string
}

export type DocStatus = 'Processing' | 'Indexed' | 'Failed'

export interface DocEntry {
  id: string
  name: string
  sizeLabel: string
  uploadedAt: string
  status: DocStatus
  extracted: number
}

/* ---------- Integrations ---------- */

export interface IntegrationSource {
  /** the provider's own id (Slack channel id / GitHub repo id) */
  id: string
  name: string
  active: boolean
  /** resume point kept by the backend, sent back by the connector on the next pull */
  cursor: string | null
}

export interface Integration {
  connected: boolean
  /** workspace / organization the user authorized */
  account: string
  sources: IntegrationSource[]
  lastSync: string | null
}

export type Integrations = Record<Platform, Integration>

/** A channel / repository the user can choose to monitor. */
export interface SourceOption {
  id: string
  name: string
}

/* ---------- Access + audit ---------- */

export interface ApiKey {
  id: string
  label: string
  prefix: string
  last4: string
  lastUsed: string | null
  createdAt: string
  status: 'active' | 'revoked'
}

export interface AuditEntry {
  id: string
  at: string
  kind: 'hitl' | 'context' | 'drift' | 'system'
  agent: string
  request: string
  constraintRef?: string
  approved?: boolean
  note?: string
}

export interface AuditRow extends AuditEntry {
  projectId: string
  projectName: string
}

/** Everything the mock backend keeps per project (the real backend owns this). */
export interface ProjectData {
  structural: StructuralDoc
  dev: DevDoc
  docs: DocEntry[]
  knowledge: KnowledgeNode[]
  integrations: Integrations
  keys: ApiKey[]
  audit: AuditEntry[]
}
