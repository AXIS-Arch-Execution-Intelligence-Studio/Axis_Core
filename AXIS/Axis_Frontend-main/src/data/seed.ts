import type { Edge } from '@xyflow/react'
import { constraintsFromCanvas } from '../lib/constraints'
import { daysAgo, hoursAgo, minutesAgo } from '../lib/util'
import type {
  AuditEntry,
  DocEntry,
  Integration,
  KnowledgeNode,
  Platform,
  Project,
  ProjectData,
  StageNode,
  StructuralNode,
  SourceOption,
  User,
} from '../types'

/** Mock account — replaced by the real login in the auth phase. */
export const DEMO_USER: User & { password: string } = {
  name: 'Ash Blaze',
  email: 'ash@acme.ai',
  password: 'axis-demo',
  role: 'Technical Lead',
}

export const seedProjects = (): Project[] => [
  {
    id: 'p-syntropy',
    name: 'Syntropy Core',
    description: 'Multi-agent orchestration layer for production inference pipelines.',
    updatedAt: hoursAgo(2),
  },
  {
    id: 'p-nexus',
    name: 'Nexus Middleware',
    description: 'Low-latency gRPC ingress bridge routing multimodal streams to edge compute.',
    updatedAt: minutesAgo(14),
  },
  {
    id: 'p-hyperion',
    name: 'Hyperion Ledger',
    description: 'Immutable audit state synchronizer recording parameter drift and alignment decisions.',
    updatedAt: daysAgo(1),
  },
]

/* ---------------- structural canvas ---------------- */

const structuralNodes = (): StructuralNode[] => [
  { id: 'n-frontend', type: 'structural', position: { x: 0, y: 170 }, data: { label: 'Frontend', kind: 'frontend', props: [['Host', 'Next.js Edge'], ['Port', '443 / SSL']] } },
  { id: 'n-gateway', type: 'structural', position: { x: 290, y: 150 }, data: { label: 'API Gateway', kind: 'gateway', props: [['Routing', 'Envoy Mesh'], ['Rate Limit', '12.5k rps']] } },
  { id: 'n-auth', type: 'structural', position: { x: 600, y: 10 }, data: { label: 'Auth Service', kind: 'auth', props: [['Protocol', 'OAuth2 / OIDC'], ['Latency', '1.8 ms']] } },
  { id: 'n-core', type: 'structural', position: { x: 600, y: 290 }, data: { label: 'Core Engine', kind: 'service', props: [['Instances', '6 Replicas'], ['Thread Pool', '96 Worker']] } },
  { id: 'n-postgres', type: 'structural', position: { x: 920, y: 120 }, data: { label: 'Postgres Cluster', kind: 'database', props: [['Engine', 'PostgreSQL 16'], ['Replicas', '3 (sync)']] } },
  { id: 'n-vector', type: 'structural', position: { x: 920, y: 380 }, data: { label: 'Vector Store', kind: 'database', props: [['Engine', 'pgvector'], ['Dimension', '1,536-d']] } },
]

const structuralEdges = (): Edge[] =>
  [
    ['n-frontend', 'n-gateway'],
    ['n-gateway', 'n-auth'],
    ['n-gateway', 'n-core'],
    ['n-core', 'n-postgres'],
    ['n-core', 'n-vector'],
    ['n-auth', 'n-postgres'],
  ].map(([source, target]) => ({ id: `e-${source}-${target}`, source, target }))

/* ---------------- developmental canvas ---------------- */

const stageNodes = (): StageNode[] => [
  { id: 's-auth', type: 'stage', position: { x: 0, y: 60 }, data: { title: 'Auth API', description: 'Identity validation, token exchange and zero-trust mesh boundary.', status: 'Deployed', target: 'Latency < 14ms', release: 'v1.12.0' } },
  { id: 's-routing', type: 'stage', position: { x: 340, y: 60 }, data: { title: 'Core Routing', description: 'L7 semantic routing, workload distribution and dynamic path fallback.', status: 'Validated', target: '45k concurrent', release: 'v3.4.1' } },
  { id: 's-data', type: 'stage', position: { x: 680, y: 60 }, data: { title: 'Data Persistence', description: 'Multi-region distributed state stores, mutation logs and cold archives.', status: 'In Progress', target: 'Replica sync 99.98%', release: 'v2.0.0-rc' } },
  { id: 's-edge', type: 'stage', position: { x: 1020, y: 60 }, data: { title: 'Edge Distribution', description: 'Global points of presence cache warm-up and TLS termination edge proxy.', status: 'Queued', target: '64 points of presence' } },
]

const stageEdges = (): Edge[] =>
  [
    ['s-auth', 's-routing'],
    ['s-routing', 's-data'],
    ['s-data', 's-edge'],
  ].map(([source, target]) => ({ id: `e-${source}-${target}`, source, target }))

/* ---------------- knowledge ---------------- */

const knowledge = (nodes: StructuralNode[], edges: Edge[]): KnowledgeNode[] => [
  ...constraintsFromCanvas(nodes, edges, 4),
  {
    id: 'k-d014',
    ref: 'D-014',
    kind: 'decision',
    title: 'All database access goes through Core Engine',
    body: 'Services other than Core Engine must not open connections to Postgres or the vector store. Use the Core Engine data API.',
    status: 'active',
    severity: 'high',
    source: { type: 'slack', label: '#arch-decisions', detail: '@ash.blaze · Sep 18 · thread of 14 messages' },
    supersedes: 'k-d009',
    createdAt: daysAgo(32),
  },
  {
    id: 'k-d009',
    ref: 'D-009',
    kind: 'decision',
    title: 'Frontend may read from replicas directly',
    body: 'Read-only dashboard widgets can query a Postgres replica from the frontend tier.',
    status: 'superseded',
    severity: 'medium',
    source: { type: 'slack', label: '#backend', detail: '@marcus.tran · Jul 02' },
    createdAt: daysAgo(110),
  },
  {
    id: 'k-d017',
    ref: 'D-017',
    kind: 'decision',
    title: 'Service-to-service calls go through the API Gateway',
    body: 'Every inter-service call is routed through the Envoy mesh so rate limits and tracing apply. No direct pod-to-pod HTTP.',
    status: 'active',
    severity: 'high',
    source: { type: 'github', label: 'acme/gateway-config#212', detail: 'PR review · approved by 3' },
    createdAt: daysAgo(21),
  },
  {
    id: 'k-d021',
    ref: 'R-021',
    kind: 'requirement',
    title: 'Tokens are validated by Auth Service only',
    body: 'Every endpoint validates OAuth2/OIDC tokens through Auth Service. No custom auth or home-grown JWT handling.',
    status: 'active',
    severity: 'high',
    source: { type: 'document', label: 'System_Requirement_Spec_v2.4.pdf', detail: '§4.2.1 Authentication' },
    createdAt: daysAgo(45),
  },
  {
    id: 'k-t008',
    ref: 'T-008',
    kind: 'constraint',
    title: 'Edge Distribution is blocked until Data Persistence ships',
    body: 'Stage 04 depends on Stage 03. Do not start CDN or edge-cache work before replica sync is complete.',
    status: 'active',
    severity: 'medium',
    source: { type: 'canvas', label: 'Developmental canvas', detail: 'Stage 04 ← Stage 03' },
    createdAt: daysAgo(12),
  },
  {
    id: 'k-d025',
    ref: 'D-025',
    kind: 'decision',
    title: 'Internal calls use gRPC; REST only at the edge',
    body: 'Between services we use gRPC with protobuf contracts. REST/JSON is reserved for the public API surface.',
    status: 'active',
    severity: 'medium',
    source: { type: 'slack', label: '#backend', detail: '@priya.nair · Oct 04' },
    supersedes: 'k-d011',
    createdAt: daysAgo(16),
  },
  {
    id: 'k-d011',
    ref: 'D-011',
    kind: 'decision',
    title: 'REST everywhere for service communication',
    body: 'All services expose REST/JSON endpoints, including internal ones.',
    status: 'superseded',
    severity: 'low',
    source: { type: 'slack', label: '#backend', detail: '@marcus.tran · Jun 11' },
    createdAt: daysAgo(130),
  },
]

/* ---------------- docs ---------------- */

const docs = (): DocEntry[] => [
  { id: 'd1', name: 'System_Requirement_Spec_v2.4.pdf', sizeLabel: '4.8 MB', uploadedAt: daysAgo(25), status: 'Indexed', extracted: 6 },
  { id: 'd2', name: 'Architecture_Blueprint_Q3.md', sizeLabel: '842 KB', uploadedAt: daysAgo(27), status: 'Indexed', extracted: 4 },
  { id: 'd3', name: 'Data_Residency_Governance_2025.pdf', sizeLabel: '2.1 MB', uploadedAt: daysAgo(50), status: 'Indexed', extracted: 2 },
]

/* ---------------- integrations ---------------- */

export const PROVIDER_OPTIONS: Record<Platform, { account: string; sources: SourceOption[] }> = {
  slack: {
    account: 'acme-eng.slack.com',
    sources: [
      { id: 'C01ARCH', name: '#arch-decisions' },
      { id: 'C01BACK', name: '#backend' },
      { id: 'C01FRNT', name: '#frontend' },
      { id: 'C01INCD', name: '#incidents' },
      { id: 'C01RAND', name: '#random' },
    ],
  },
  github: {
    account: 'github.com/acme',
    sources: [
      { id: 'R_syntropy-core', name: 'acme/syntropy-core' },
      { id: 'R_gateway-config', name: 'acme/gateway-config' },
      { id: 'R_infra-terraform', name: 'acme/infra-terraform' },
      { id: 'R_docs', name: 'acme/docs' },
    ],
  },
}

export const disconnected = (): Integration => ({ connected: false, account: '', sources: [], lastSync: null })

/* ---------------- keys + audit ---------------- */

const keys = () => [
  { id: 'k1', label: 'Claude Code — Ahmed', prefix: 'axis_live_', last4: '3f9a', lastUsed: minutesAgo(12), createdAt: daysAgo(3), status: 'active' as const },
  { id: 'k2', label: 'Cursor — Baber', prefix: 'axis_live_', last4: '88c1', lastUsed: minutesAgo(1), createdAt: daysAgo(14), status: 'active' as const },
  { id: 'k3', label: 'CI pipeline', prefix: 'axis_live_', last4: 'e140', lastUsed: daysAgo(4), createdAt: daysAgo(30), status: 'active' as const },
]

const audit = (): AuditEntry[] => [
  { id: 'a1', at: minutesAgo(26), kind: 'hitl', agent: 'Claude Code', approved: false, constraintRef: 'D-014', request: 'Query the orders table directly from the React dashboard component', note: 'Developer declined and used the Core Engine data API instead.' },
  { id: 'a2', at: hoursAgo(3), kind: 'hitl', agent: 'Cursor', approved: true, constraintRef: 'D-025', request: 'Add a REST endpoint for the internal billing service', note: 'Override accepted — prototype only.' },
  { id: 'a3', at: hoursAgo(5), kind: 'context', agent: 'Claude Code', request: 'Implement token refresh in the session module', note: 'Injected R-021 (1 rule).' },
  { id: 'a4', at: hoursAgo(9), kind: 'drift', agent: 'GitHub PR #231', constraintRef: 'D-017', request: 'PR adds a direct HTTP call from Auth Service to Core Engine', note: 'Awaiting review.' },
  { id: 'a5', at: daysAgo(2), kind: 'system', agent: 'A.X.I.S.', request: 'Slack sync: 14 messages → 2 decisions extracted', note: 'D-025 supersedes D-011.' },
]

/* ---------------- assembled ---------------- */

export function buildProjectData(variant: 'primary' | 'secondary' = 'primary'): ProjectData {
  const nodes = structuralNodes()
  const edges = structuralEdges()
  return {
    structural: {
      nodes,
      edges,
      version: 4,
      history: [
        { version: 4, at: daysAgo(1), summary: 'Added Vector Store, routed Auth to Postgres' },
        { version: 3, at: daysAgo(9), summary: 'Introduced API Gateway tier' },
        { version: 2, at: daysAgo(21), summary: 'Split Core Engine from Auth Service' },
        { version: 1, at: daysAgo(38), summary: 'Initial topology' },
      ],
    },
    dev: { nodes: stageNodes(), edges: stageEdges() },
    docs: docs(),
    knowledge: knowledge(nodes, edges),
    integrations: { slack: disconnected(), github: disconnected() },
    keys: keys(),
    audit: variant === 'primary' ? audit() : audit().slice(3),
  }
}

export function buildEmptyProjectData(): ProjectData {
  return {
    structural: { nodes: [], edges: [], version: 0, history: [] },
    dev: { nodes: [], edges: [] },
    docs: [],
    knowledge: [],
    integrations: { slack: disconnected(), github: disconnected() },
    keys: [],
    audit: [],
  }
}
