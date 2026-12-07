-- MANUAL ACTIVATION ONLY: run in the existing Supabase project's SQL Editor
-- after independently verifying migration 081 and the APP Admin identity.
-- This changes only membership rows. It does not alter either Admin account.
-- The SQL Editor operator is recorded in Supabase query history; granted_by
-- remains NULL because SQL Editor does not provide an authenticated app user.

-- Read-only identity check. Expect exactly one APP Admin row before proceeding.
select u.id, u.email, p.role, p.workspace
from auth.users u
join public.profiles p on p.id = u.id
where lower(u.email) = 'app.admin@attendance.local';

begin;
do $grant_unified_admin$
declare v_app_admin_id uuid;
begin
  select u.id into strict v_app_admin_id
  from auth.users u
  join public.profiles p on p.id = u.id
  where lower(u.email) = 'app.admin@attendance.local'
    and p.role = 'Admin' and p.workspace = 'APP';

  insert into public.admin_workspace_memberships (user_id, workspace, hr_scope)
  values (v_app_admin_id, 'APP', 'ITC'),
         (v_app_admin_id, 'WAIS', 'MAIN')
  on conflict (user_id, workspace, hr_scope) do nothing;

  if (select count(*) from public.admin_workspace_memberships
      where user_id = v_app_admin_id) <> 2 then
    raise exception 'Unexpected APP Admin membership set; transaction rolled back';
  end if;
end $grant_unified_admin$;
commit;

-- Read-only postcheck. Expect APP/ITC and WAIS/MAIN for APP Admin.
select u.email, m.workspace, m.hr_scope, m.granted_at
from public.admin_workspace_memberships m
join auth.users u on u.id = m.user_id
where lower(u.email) = 'app.admin@attendance.local'
order by m.workspace;
