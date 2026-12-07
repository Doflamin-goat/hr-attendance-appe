-- READ ONLY. Run manually in the intended Supabase project and retain the results
-- for independent review before drafting any forward-only Unified Admin migration.
-- This script makes no schema, account, or data changes.

-- Applied migration versions (confirm 077-080 and the actual latest version).
select version from supabase_migrations.schema_migrations order by version desc limit 15;

-- Current columns and constraints for the identity and scoped workflow tables.
select table_schema, table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema in ('public', 'storage')
  and table_name in ('profiles','employees','leave_requests','exemptions',
    'service_events','calendar_events','calendar_event_participants','audit_logs',
    'main_daily_attendance','main_attendance_sources','objects')
order by table_schema, table_name, ordinal_position;

select n.nspname as schema_name, c.relname as table_name, con.conname,
       pg_get_constraintdef(con.oid) as definition
from pg_constraint con
join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in
  ('profiles','employees','leave_requests','exemptions','service_events',
   'calendar_events','calendar_event_participants','audit_logs')
order by c.relname, con.conname;

-- RLS flags and every active policy on the affected public and Storage objects.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public','storage') and c.relkind in ('r','p')
  and c.relname in ('profiles','employees','late_records','manual_late_records',
    'exemptions','exemption_pictures','date_exemption_rules','absences',
    'half_day_records','leave_requests','employee_leave_adjustments',
    'main_daily_attendance','main_attendance_sources','main_biometric_mappings',
    'uploaded_files','service_events','service_event_employees',
    'service_event_effects','itc_service_attendance_effects','paid_rest_records',
    'paid_rest_effects','paid_rest_upload_punches','calendar_events',
    'calendar_event_participants','audit_logs','suspensions','suspension_dates',
    'suspension_effects','objects')
order by n.nspname, c.relname;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where (schemaname = 'public' and tablename in
  ('profiles','employees','late_records','manual_late_records','exemptions',
   'exemption_pictures','date_exemption_rules','absences','half_day_records',
   'leave_requests','employee_leave_adjustments','main_daily_attendance',
   'main_attendance_sources','main_biometric_mappings','uploaded_files',
   'service_events','service_event_employees','service_event_effects',
   'itc_service_attendance_effects','paid_rest_records','paid_rest_effects',
   'paid_rest_upload_punches','calendar_events','calendar_event_participants',
   'audit_logs','suspensions','suspension_dates','suspension_effects'))
   or (schemaname = 'storage' and tablename = 'objects')
order by schemaname, tablename, cmd, policyname;

-- Actual SQL/PLpgSQL bodies and role/anon execution grants. Include overloads.
select n.nspname as schema_name, p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in
  ('attendance_role','attendance_workspace','attendance_hr_scope',
   'review_exemption','review_leave_request','review_leave_request_main',
   'update_itc_service_authorization','save_calendar_event',
   'delete_calendar_event','service_reference')
order by p.proname, arguments;

-- Table grants, including any paths that could bypass or broaden planned RLS.
select table_schema, table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema in ('public','storage')
  and grantee in ('anon','authenticated','PUBLIC')
  and table_name in ('profiles','employees','late_records','exemptions',
    'leave_requests','absences','service_events','paid_rest_records',
    'calendar_events','audit_logs','suspensions','objects')
order by table_schema, table_name, grantee, privilege_type;

-- Aggregate only: verify existing role/workspace combinations without identities.
select role, workspace, count(*) as account_count
from public.profiles group by role, workspace order by role, workspace;
