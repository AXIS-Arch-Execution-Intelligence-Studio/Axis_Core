-- 0005_document_sources.sql : an uploaded document is a `source` with no integration
-- (docs/schema-alignment.md, open gap 3).
--
-- Safe to run twice, and safe on a schema where `source` already has these columns:
-- every step checks the current state first.

-- 1) new columns --------------------------------------------------------------
alter table source
  add column if not exists project_id uuid references project (id) on delete cascade,
  add column if not exists error      text;

-- status: queued -> processing -> done | failed. Rows that exist before this migration are
-- Slack/GitHub sources that are already set up, so they start as 'done'; new rows start as 'queued'.
do $$ begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = current_schema() and table_name = 'source' and column_name = 'status') then
    alter table source add column status varchar(50) not null default 'done'
      constraint source_status_check check (status in ('queued', 'processing', 'done', 'failed'));
    alter table source alter column status set default 'queued';
  end if;
end $$;

-- 2) project_id: fill from the integration where it is missing, then require it ---
update source s set project_id = i.project_id
  from integration i
 where s.integration_id = i.id and s.project_id is null;

alter table source alter column project_id set not null;
create index if not exists source_project_idx on source (project_id);

-- 3) a document source has no integration ----------------------------------------
alter table source alter column integration_id drop not null;

-- 4) allow source_type = 'document' -----------------------------------------------
-- The check constraint is looked up by what it checks, not by a guessed name. The values it
-- already allows are kept and 'document' is added. A source_type check that already allows
-- 'document' is left alone; if there is no such check, none is added.
do $$
declare
  con    record;
  vals   text[];
begin
  for con in
    select c.conname, pg_get_constraintdef(c.oid) as def
      from pg_constraint c
     where c.conrelid = 'source'::regclass and c.contype = 'c'
       and c.conkey = array[(select attnum from pg_attribute
                              where attrelid = 'source'::regclass and attname = 'source_type')]
  loop
    select array_agg(distinct m[1]) into vals from regexp_matches(con.def, '''([^'']+)''', 'g') as m;
    if vals is null or 'document' = any (vals) then
      continue;
    end if;
    vals := vals || 'document'::text;
    execute format('alter table source drop constraint %I', con.conname);
    execute format('alter table source add constraint %I check (source_type in (%s))', con.conname,
                   (select string_agg(quote_literal(v), ', ') from unnest(vals) as v));
  end loop;
end $$;

-- 5) ... but only a document may be without one -------------------------------------
do $$ begin
  alter table source add constraint source_integration_required
    check (source_type = 'document' or integration_id is not null);
exception when duplicate_object then null; end $$;
