-- 0004_rls.sql : Row Level Security (defence in depth)
--
-- The Core API connects with the database owner role and enforces access itself.
-- RLS protects the data if someone ever uses Supabase's auto-generated Data API
-- (the anon / authenticated keys). Rule: turn RLS ON everywhere, then allow only
-- what a signed-in lead/manager legitimately needs - read access inside their own organization.

do $$
declare t text;
begin
  for t in select unnest(array[
    'organization','app_user','project','project_member','api_key','integration','source',
    'document','evidence','knowledge_node','project_counter','trace_link','evidence_link',
    'drift_alert','hitl_decision','canvas_version','audit_event','oauth_attempt','integration_secret'])
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- SECURITY DEFINER avoids policy recursion on app_user.
create or replace function my_org() returns uuid
language sql stable security definer set search_path = public as $$
  select organization_id from app_user where id = auth.uid()
$$;

create policy org_read      on organization   for select to authenticated using (id = my_org());
create policy users_read    on app_user       for select to authenticated using (organization_id = my_org());
create policy project_read  on project        for select to authenticated using (organization_id = my_org());
create policy node_read     on knowledge_node for select to authenticated
  using (project_id in (select id from project where organization_id = my_org()));
create policy link_read     on trace_link     for select to authenticated
  using (source_node_id in (select id from knowledge_node
         where project_id in (select id from project where organization_id = my_org())));

-- api_key, integration_secret, oauth_attempt, evidence, document, canvas_version, audit_event ...:
-- no policy = no access through the Data API. Only the Core service can touch them.
