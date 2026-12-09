-- 0006_align_dev_schema.sql : bring the schema in line with the development ER diagram
-- (docs/schema-alignment.md, "Current tables"; diagrams/erd.jpeg and the class diagram).
--
-- Runs once, on top of 0001..0005. Not applied to any real database by this commit.
-- Deliberate extras kept beyond the 16-table diagram (the UI and the agents need them):
--   knowledge_node: ref, source_type, source_label, source_detail, origin_key   (rule id + source chip)
--   api_key: prefix, last4, last_used_at          integration: account_name, last_synced_at
--   source: cursor                                canvas_version: kind (structural | dev)
--   tables: document, project_counter, integration_secret, oauth_attempt
-- audit_event is removed: the Audit screen is built from check_log, hitl_decision, drift_alert,
-- canvas_version and api_key.

-- 1) app_user -> profile (email stays in Supabase Auth) ---------------------------------------
alter table app_user rename to profile;
alter table profile drop column email_address;
alter index app_user_org_idx rename to profile_org_idx;
alter table project_member rename column user_id to profile_id;

create or replace function my_org() returns uuid
language sql stable security definer set search_path = public as $$
  select organization_id from profile where id = auth.uid()
$$;

-- 2) integration ------------------------------------------------------------------------------
alter table integration rename column connected_at to created_at;

-- 3) source -----------------------------------------------------------------------------------
alter table source
  add column if not exists version    integer     not null default 1,
  add column if not exists created_at timestamptz not null default now();

-- 4) evidence ---------------------------------------------------------------------------------
-- Uploaded documents are sources: give every document that has no source one, and point its evidence at it.
insert into source (project_id, integration_id, source_type, external_id, name, status)
select d.project_id, null, 'document', d.id::text, left(d.name, 255),
       case d.status when 'Indexed' then 'done' when 'Failed' then 'failed' else 'queued' end
  from document d
 where not exists (select 1 from source s
                    where s.project_id = d.project_id and s.source_type = 'document' and s.external_id = d.id::text);
update evidence e set source_id = s.id
  from document d, source s
 where e.source_id is null and e.document_id = d.id
   and s.project_id = d.project_id and s.source_type = 'document' and s.external_id = d.id::text;
delete from evidence where source_id is null;

alter table evidence rename column parent_external_id to thread_key;
alter table evidence rename column meta to metadata;
alter table evidence
  add column author_role varchar(50),
  add column occurred_at timestamptz,
  add column edited_at   timestamptz,
  add column attempts    integer not null default 0,
  add column expires_at  timestamptz;
update evidence set occurred_at = created_at;                 -- created_at was "when it was written at the source"
alter table evidence alter column occurred_at set not null;
alter table evidence alter column occurred_at set default now();
update evidence set created_at = ingested_at;                 -- created_at is now "when we stored it"
update evidence set metadata = metadata || jsonb_build_object('source_state', source_state) where source_state is not null;
update evidence set evidence_type = 'document_section' where evidence_type = 'document_chunk';
alter table evidence drop column ingested_at;
alter table evidence drop column source_state;
alter table evidence drop column embedding;                   -- only knowledge nodes are embedded
alter table evidence drop column document_id;                 -- also drops the "source or document" check
alter table evidence alter column source_id set not null;

-- 5) knowledge_node ---------------------------------------------------------------------------
alter table knowledge_node
  add column related_terms  text[],
  add column progress       varchar(50),
  add column valid_from     timestamptz not null default now(),
  add column superseded_at  timestamptz;
update knowledge_node set valid_from = created_at;
update knowledge_node n set superseded_at = coalesce(
    (select min(t.created_at) from trace_link t where t.target_node_id = n.id and t.link_type = 'supersedes'), n.updated_at)
 where n.status = 'superseded';
alter table knowledge_node drop constraint knowledge_node_kind_check;
alter table knowledge_node add constraint knowledge_node_kind_check
  check (kind in ('requirement', 'decision', 'constraint', 'component', 'stage'));

-- 6) trace_link and evidence_link carry their project --------------------------------------------
alter table trace_link add column project_id uuid references project (id) on delete cascade;
update trace_link t set project_id = n.project_id from knowledge_node n where n.id = t.source_node_id;
alter table trace_link alter column project_id set not null;
create index trace_link_project_idx on trace_link (project_id);

alter table evidence_link
  add column project_id uuid references project (id) on delete cascade,
  add column quote      text,                                  -- the exact source sentence of the rule
  add column created_at timestamptz not null default now();
update evidence_link l set project_id = n.project_id from knowledge_node n where n.id = l.node_id;
alter table evidence_link alter column project_id set not null;
create index evidence_link_evidence_idx on evidence_link (evidence_id);

-- 7) canvas_version: one row id, one snapshot ---------------------------------------------------
alter table canvas_version add column id uuid not null default gen_random_uuid();
alter table canvas_version add column snapshot jsonb;
update canvas_version set snapshot = jsonb_build_object('nodes', nodes, 'edges', edges, 'summary', summary);
alter table canvas_version alter column snapshot set not null;
alter table canvas_version drop column nodes, drop column edges, drop column summary;
alter table canvas_version drop constraint canvas_version_pkey;
alter table canvas_version add primary key (id);
alter table canvas_version add constraint canvas_version_project_kind_version_uq unique (project_id, kind, version);

-- 8) pr_check and check_log (new) ---------------------------------------------------------------
create table pr_check (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references project (id) on delete cascade,
  source_id    uuid not null references source (id) on delete cascade,
  pr_number    integer not null,
  head_sha     varchar(64) not null,
  status       varchar(50) not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  created_at   timestamptz not null default now(),
  finished_at  timestamptz,
  unique (source_id, pr_number, head_sha)
);
create index pr_check_project_idx on pr_check (project_id);

create table check_log (
  id                  uuid primary key default gen_random_uuid(),
  project_id          uuid not null references project (id) on delete cascade,
  api_key_id          uuid references api_key (id) on delete set null,
  agent               varchar(100),
  event               varchar(50) not null check (event in ('context', 'check', 'decision')),
  prompt              text not null,
  file_paths          jsonb,
  current_stage_id    uuid references knowledge_node (id) on delete set null,
  retrieved_node_ids  uuid[],
  llm_output          jsonb,
  models              jsonb,
  timings_ms          jsonb,
  status              varchar(50) not null default 'ok' check (status in ('ok', 'allow', 'confirm', 'degraded', 'failed')),
  created_at          timestamptz not null default now()
);
create index check_log_project_idx on check_log (project_id, created_at desc);

-- context requests that were logged in audit_event become check_log rows
insert into check_log (project_id, api_key_id, agent, event, prompt, llm_output, status, created_at)
select project_id, api_key_id, left(agent, 100), 'context', request,
       case when note is null then null else jsonb_build_object('note', note) end, 'ok', at
  from audit_event where kind = 'context';

-- 9) hitl_decision: linked to the check that asked the question -----------------------------------
alter table hitl_decision
  add column project_id       uuid references project (id) on delete cascade,
  add column check_id         uuid,
  add column question_type    varchar(50) not null default 'constraint_conflict',
  add column chosen_node_id   uuid references knowledge_node (id) on delete set null;
update hitl_decision h set project_id = n.project_id, check_id = gen_random_uuid()
  from knowledge_node n where n.id = h.constraint_id;
insert into check_log (id, project_id, api_key_id, agent, event, prompt, status, created_at)
select h.check_id, h.project_id, h.api_key_id, left(h.agent, 100), 'check', h.request, 'confirm', h.created_at
  from hitl_decision h;
alter table hitl_decision rename column constraint_id to node_id;
alter table hitl_decision drop column request;
alter table hitl_decision alter column project_id set not null;
alter table hitl_decision alter column check_id set not null;
alter table hitl_decision add constraint hitl_decision_check_fk foreign key (check_id) references check_log (id) on delete cascade;
create index hitl_decision_project_idx on hitl_decision (project_id, created_at desc);

-- 10) drift_alert: comes from a pull request check, with the file and line ---------------------------
alter table drift_alert
  add column project_id  uuid references project (id) on delete cascade,
  add column pr_check_id uuid references pr_check (id) on delete cascade,   -- null only for alerts from before 0006
  add column path        text,
  add column line        integer,
  add column severity    varchar(50),
  add column confirmed   boolean not null default false;
update drift_alert d set project_id = e.project_id from evidence e where e.id = d.evidence_id;
update drift_alert d set severity = coalesce(n.severity, 'medium') from knowledge_node n where n.id = d.constraint_id;
alter table drift_alert rename column constraint_id to node_id;
alter table drift_alert drop column evidence_id;
alter table drift_alert alter column project_id set not null;
alter table drift_alert drop constraint drift_alert_status_check;
alter table drift_alert add constraint drift_alert_status_check check (status in ('open', 'resolved', 'dismissed'));
alter table drift_alert add constraint drift_alert_severity_check check (severity in ('high', 'medium', 'low'));
create index drift_alert_project_idx on drift_alert (project_id, created_at desc);

-- 11) audit_event goes away -------------------------------------------------------------------
drop table audit_event;

-- 12) row level security on the new tables (no policy = Core service only) ---------------------------
alter table check_log enable row level security;
alter table pr_check  enable row level security;
