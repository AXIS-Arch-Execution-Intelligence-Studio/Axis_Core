-- 0002_graph.sql : documents, evidence, knowledge graph, vectors, search
-- Report tables 4.19 - 4.24 plus the "document" table the upload screen needs.

create table document (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references project (id) on delete cascade,
  name         varchar(500) not null,
  size_bytes   bigint not null,
  status       varchar(20) not null default 'Processing' check (status in ('Processing', 'Indexed', 'Failed')),
  extracted    integer not null default 0,
  error        text,
  uploaded_by  uuid references app_user (id),
  uploaded_at  timestamptz not null default now()
);
create index document_project_idx on document (project_id, uploaded_at desc);

-- Table 4.19 -----------------------------------------------------------------
-- Raw items (Slack message, PR, doc chunk). 384 = bge-small-en-v1.5 output size.
-- source_id is NULL for document chunks (they hang off document_id instead).
create table evidence (
  id                  uuid primary key default gen_random_uuid(),
  project_id          uuid not null references project (id) on delete cascade,
  source_id           uuid references source (id) on delete cascade,
  document_id         uuid references document (id) on delete cascade,
  evidence_type       varchar(100) not null,
  external_id         varchar(255),
  parent_external_id  varchar(255),
  author              varchar(255),
  content             text not null,
  url                 text,
  item_status         varchar(50) not null default 'pending',  -- pending | processed | skipped | failed
  source_state        varchar(50),                              -- the item's own state: open / merged / edited ...
  meta                jsonb not null default '{}'::jsonb,
  embedding           vector(384),
  created_at          timestamptz not null default now(),       -- when the item was written at the source
  ingested_at         timestamptz not null default now(),
  check (source_id is not null or document_id is not null)
);
create unique index evidence_source_ext_uq on evidence (source_id, external_id) where source_id is not null;
create index evidence_project_idx on evidence (project_id, item_status);
create index evidence_embedding_hnsw on evidence using hnsw (embedding vector_cosine_ops);

-- Table 4.20 -----------------------------------------------------------------
create table knowledge_node (
  id               uuid primary key default gen_random_uuid(),
  project_id       uuid not null references project (id) on delete cascade,
  ref              varchar(40) not null,                       -- D-104, C-105, CV-DB ... shown in the UI
  kind             varchar(100) not null check (kind in ('requirement', 'decision', 'constraint', 'component')),
  title            varchar(500) not null,
  body             text not null,
  status           varchar(50) not null default 'active' check (status in ('active', 'superseded')),
  confidence       numeric(5,4),
  created_by       uuid references app_user (id),
  decision_number  integer,
  rule_patterns    jsonb,                                      -- {"forbidden_terms": ["direct sql", ...]}
  severity         varchar(50) check (severity in ('high', 'medium', 'low')),
  position_x       numeric(12,4),
  position_y       numeric(12,4),
  code_paths       jsonb,
  -- where it came from (the UI's "source" chip)
  source_type      varchar(20) not null check (source_type in ('slack', 'github', 'document', 'canvas')),
  source_label     varchar(500) not null,
  source_detail    varchar(500) not null default '',
  origin_key       varchar(255),                               -- stable id for canvas rules ("cv-db-<nodeId>")
  embedding        vector(384),
  keyword_index    tsvector generated always as (
                     setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                     setweight(to_tsvector('english', coalesce(body, '')),  'B')
                   ) stored,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (project_id, ref)
);
create unique index knowledge_node_origin_uq on knowledge_node (project_id, origin_key) where origin_key is not null;
create index knowledge_node_project_idx on knowledge_node (project_id, status);
create index knowledge_node_embedding_hnsw on knowledge_node using hnsw (embedding vector_cosine_ops);
create index knowledge_node_keyword_gin on knowledge_node using gin (keyword_index);
create trigger knowledge_node_touch before update on knowledge_node
  for each row execute function touch_updated_at();

-- per-project counter so refs stay D-101, D-102 ... without gaps or races
create table project_counter (project_id uuid primary key references project (id) on delete cascade, last_seq integer not null);
create or replace function next_node_seq(p_project uuid) returns integer language sql as $$
  insert into project_counter (project_id, last_seq) values (p_project, 101)
  on conflict (project_id) do update set last_seq = project_counter.last_seq + 1
  returning last_seq;
$$;

-- Table 4.21 -----------------------------------------------------------------
create table trace_link (
  id              uuid primary key default gen_random_uuid(),
  source_node_id  uuid not null references knowledge_node (id) on delete cascade,
  target_node_id  uuid not null references knowledge_node (id) on delete cascade,
  link_type       varchar(100) not null check (link_type in ('supersedes', 'depends_on', 'derived_from', 'conflicts_with', 'related_to')),
  created_at      timestamptz not null default now(),
  check (source_node_id <> target_node_id),
  unique (source_node_id, target_node_id, link_type)
);
create index trace_link_target_idx on trace_link (target_node_id);

-- Table 4.22 -----------------------------------------------------------------
create table evidence_link (
  node_id      uuid not null references knowledge_node (id) on delete cascade,
  evidence_id  uuid not null references evidence (id) on delete cascade,
  primary key (node_id, evidence_id)
);

-- Table 4.23 -----------------------------------------------------------------
create table drift_alert (
  id            uuid primary key default gen_random_uuid(),
  evidence_id   uuid not null references evidence (id) on delete cascade,
  constraint_id uuid not null references knowledge_node (id) on delete cascade,
  details       text not null,
  status        varchar(50) not null default 'open' check (status in ('open', 'resolved')),
  created_at    timestamptz not null default now(),
  resolved_at   timestamptz
);

-- Table 4.24 -----------------------------------------------------------------
create table hitl_decision (
  id            uuid primary key default gen_random_uuid(),
  constraint_id uuid not null references knowledge_node (id) on delete cascade,
  api_key_id    uuid not null references api_key (id),
  request       text not null,
  approved      boolean not null,
  channel       varchar(50) not null default 'mcp',
  agent         varchar(255),
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Hybrid search: vector rank + keyword rank, fused with Reciprocal Rank Fusion.
--   score = 1/(k + vector_rank) + 1/(k + keyword_rank),  k = 60
-- p_tsquery is built by the app from sanitised tokens, e.g.  'redis | cache | session'
-- ---------------------------------------------------------------------------
create or replace function hybrid_search_nodes(
  p_project    uuid,
  p_embedding  vector(384),
  p_tsquery    text,
  p_limit      integer default 8,
  p_pool       integer default 40,
  p_rrf_k      integer default 60
) returns table (node_id uuid, score double precision, similarity double precision, vec_rank integer, kw_rank integer)
language sql stable as $$
  with q as (
    select case when coalesce(p_tsquery, '') = '' then null else to_tsquery('english', p_tsquery) end as tsq
  ),
  vec as (
    select n.id, (row_number() over (order by n.embedding <=> p_embedding))::int as r
    from knowledge_node n
    where n.project_id = p_project and n.status = 'active' and n.embedding is not null
    order by n.embedding <=> p_embedding
    limit p_pool
  ),
  kw as (
    select n.id, (row_number() over (order by ts_rank_cd(n.keyword_index, q.tsq) desc))::int as r
    from knowledge_node n, q
    where n.project_id = p_project and n.status = 'active'
      and q.tsq is not null and n.keyword_index @@ q.tsq
    order by ts_rank_cd(n.keyword_index, q.tsq) desc
    limit p_pool
  ),
  fused as (
    select coalesce(vec.id, kw.id) as id, vec.r as vr, kw.r as kr,
           coalesce(1.0 / (p_rrf_k + vec.r), 0) + coalesce(1.0 / (p_rrf_k + kw.r), 0) as score
    from vec full outer join kw on vec.id = kw.id
  )
  select f.id, f.score::double precision,
         (1 - (n.embedding <=> p_embedding))::double precision,
         f.vr, f.kr
  from fused f join knowledge_node n on n.id = f.id
  order by f.score desc, n.created_at desc
  limit p_limit;
$$;
