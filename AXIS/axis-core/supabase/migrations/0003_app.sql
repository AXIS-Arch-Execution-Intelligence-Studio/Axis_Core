-- 0003_app.sql : tables the frontend needs beyond the report's ERD

-- Canvas versions. Structural canvas keeps history (v1, v2, ...); the dev canvas
-- also stores versions but the UI only reads the latest.
create table canvas_version (
  project_id  uuid not null references project (id) on delete cascade,
  kind        varchar(20) not null check (kind in ('structural', 'dev')),
  version     integer not null,
  nodes       jsonb not null,
  edges       jsonb not null,
  summary     text not null default '',
  created_by  uuid references app_user (id),
  created_at  timestamptz not null default now(),
  primary key (project_id, kind, version)
);

-- The activity feed on the Audit page. HITL answers are ALSO written to hitl_decision.
create table audit_event (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references project (id) on delete cascade,
  at             timestamptz not null default now(),
  kind           varchar(20) not null check (kind in ('hitl', 'context', 'drift', 'system')),
  agent          varchar(255) not null,
  request        text not null,
  constraint_ref varchar(40),
  approved       boolean,
  note           text,
  api_key_id     uuid references api_key (id)
);
create index audit_event_project_idx on audit_event (project_id, at desc);

-- OAuth "state" for the Slack/GitHub sign-in popup. One row per attempt.
create table oauth_attempt (
  state       varchar(128) primary key,
  project_id  uuid not null references project (id) on delete cascade,
  user_id     uuid not null references app_user (id) on delete cascade,
  provider    varchar(20) not null,
  origin      text not null,                     -- the browser origin that opened the popup
  secret_id   uuid,                              -- set when the token has been exchanged
  account     text,
  error       text,
  completed   boolean not null default false,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

-- Encrypted OAuth tokens (AES-256-GCM). integration.token_reference = secret.id
create table integration_secret (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references project (id) on delete cascade,
  provider    varchar(20) not null,
  nonce       bytea not null,
  ciphertext  bytea not null,
  created_at  timestamptz not null default now()
);
