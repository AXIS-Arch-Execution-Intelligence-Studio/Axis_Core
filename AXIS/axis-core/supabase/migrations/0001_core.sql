-- 0001_core.sql : accounts, organizations, projects, API keys, integrations
-- Names follow the report's data dictionary (Tables 4.12 - 4.18).
-- Run order: 0001 -> 0002 -> 0003 -> 0004.

create extension if not exists vector;           -- pgvector (on Supabase: also Dashboard > Database > Extensions)

-- Table 4.12 -----------------------------------------------------------------
create table organization (
  id          uuid primary key default gen_random_uuid(),
  name        varchar(255) not null,
  created_at  timestamptz  not null default now()
);

-- Table 4.13 -----------------------------------------------------------------
-- "User" in the report. Only Technical Leads and Project Managers have rows here.
-- id is the SAME uuid as auth.users.id (Supabase Auth owns the password/email login).
-- Developers never get a row: they use API keys.
create table app_user (
  id               uuid primary key references auth.users (id) on delete cascade,
  organization_id  uuid not null references organization (id) on delete cascade,
  name             varchar(255) not null,
  email_address    varchar(320) not null,
  role             varchar(100) not null check (role in ('Technical Lead', 'Project Manager')),
  created_at       timestamptz not null default now()
);
create index app_user_org_idx on app_user (organization_id);

-- Table 4.14 -----------------------------------------------------------------
create table project (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  name             varchar(255) not null,
  description      text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index project_org_name_uq on project (organization_id, lower(name));

-- Table 4.15 -----------------------------------------------------------------
create table project_member (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references project (id) on delete cascade,
  user_id    uuid not null references app_user (id) on delete cascade,
  role       varchar(100) not null default 'member',
  joined_at  timestamptz not null default now(),
  unique (project_id, user_id)
);

-- Table 4.16 -----------------------------------------------------------------
-- Only the SHA-256 hash of the key is stored. The secret is shown once.
create table api_key (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references project (id) on delete cascade,
  created_by   uuid not null references app_user (id),
  label        varchar(255) not null,
  key_hash     varchar(255) not null unique,
  prefix       varchar(32)  not null default 'axis_live_',   -- UI shows prefix + last4
  last4        varchar(8)   not null,
  status       varchar(50)  not null default 'active' check (status in ('active', 'revoked')),
  created_at   timestamptz  not null default now(),
  revoked_at   timestamptz,
  last_used_at timestamptz
);
create index api_key_project_idx on api_key (project_id);

-- Table 4.17 -----------------------------------------------------------------
create table integration (
  id                   uuid primary key default gen_random_uuid(),
  project_id           uuid not null references project (id) on delete cascade,
  platform             varchar(100) not null check (platform in ('slack', 'github')),
  external_account_id  varchar(255) not null,
  account_name         varchar(255),                          -- what the UI shows ("acme.slack.com")
  token_reference      varchar(255),                          -- id of the row in integration_secret
  status               varchar(50) not null default 'active' check (status in ('active', 'disconnected')),
  connected_by         uuid references app_user (id),
  connected_at         timestamptz not null default now(),
  last_synced_at       timestamptz,
  unique (project_id, platform)
);

-- Table 4.18 -----------------------------------------------------------------
create table source (
  id              uuid primary key default gen_random_uuid(),
  integration_id  uuid not null references integration (id) on delete cascade,
  source_type     varchar(100) not null check (source_type in ('slack_channel', 'github_repo')),
  external_id     varchar(255) not null,
  name            varchar(255) not null,
  is_active       boolean not null default true,
  last_synced_at  timestamptz,
  cursor          text,                                       -- the UI's per-source sync cursor
  unique (integration_id, external_id)
);

-- helper: updated_at trigger --------------------------------------------------
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger project_touch before update on project
  for each row execute function touch_updated_at();
