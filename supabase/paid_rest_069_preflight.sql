-- Read-only inspection; review results before applying a Paid Rest migration.
-- 1. Service, employee, and generated-attendance columns.
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in ('service_events', 'service_event_employees', 'employees',
                     'half_day_records', 'absences', 'generated_undertimes',
                     'main_daily_attendance', 'uploaded_files', 'paid_rest_records')
order by table_name, ordinal_position;

-- 1a. Required pre-069 objects. A NULL prerequisite blocks 069; the
-- eight-argument Half-Day signature should not already exist before 069.
select pg_catalog.to_regclass('public.service_events') as service_events,
       pg_catalog.to_regclass('public.service_event_employees') as service_event_employees,
       pg_catalog.to_regclass('public.uploaded_files') as uploaded_files,
       pg_catalog.to_regclass('public.main_daily_attendance') as main_daily_attendance,
       pg_catalog.to_regprocedure('public.create_generated_half_day(text,text,date,text,text,text)') as existing_half_day_rpc,
       pg_catalog.to_regprocedure('public.create_generated_half_day(text,text,date,text,text,text,uuid,time)') as unexpected_069_half_day_rpc,
       pg_catalog.to_regprocedure('public.reconcile_main_service_day(uuid,date,uuid)') as main_service_reconcile,
       pg_catalog.to_regprocedure('public.reconcile_itc_service_attendance_053(uuid)') as itc_service_reconcile,
       pg_catalog.to_regprocedure('public.lock_undertime_identity(text,uuid,date)') as undertime_identity_lock,
       pg_catalog.to_regprocedure('public.parse_itc_clock_time(text)') as itc_clock_parser;

-- 1b. Normal catalog dependencies would block 069's DROP FUNCTION.
-- PL/pgSQL calls may not appear here; the prerequisite signature check above
-- and a successful one-transaction installation remain necessary.
select pg_catalog.pg_describe_object(d.classid,d.objid,d.objsubid) as dependent_object,
       d.deptype as dependency_type
from pg_catalog.pg_depend d
where d.refclassid='pg_catalog.pg_proc'::regclass
  and d.refobjid=pg_catalog.to_regprocedure('public.create_generated_half_day(text,text,date,text,text,text)')
  and d.deptype='n'
order by dependent_object;

-- 2. Existing Paid Rest objects and RLS state, if any.
select n.nspname as schema_name, c.relname as object_name, c.relkind,
       c.relrowsecurity as rls_enabled
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname like 'paid_rest%'
order by c.relname;

-- 3. Relevant deployed function definitions.
select p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) as arguments,
       pg_catalog.pg_get_functiondef(p.oid) as definition
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('create_generated_half_day', 'import_main_attendance',
                    'reconcile_main_service_day', 'reconcile_itc_service_attendance_053',
                    'service_require_hr', 'service_validate_employees',
                    'create_service_event', 'update_service_event')
order by p.proname, arguments;

-- 4. Current attendance and Service triggers.
select c.relname as table_name, t.tgname as trigger_name,
       pg_catalog.pg_get_triggerdef(t.oid) as definition
from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid = t.tgrelid
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and not t.tgisinternal
  and c.relname in ('service_events', 'service_event_employees',
                    'half_day_records', 'absences', 'generated_undertimes',
                    'main_daily_attendance')
order by c.relname, t.tgname;

-- 5. Related RLS policies and table grants.
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_catalog.pg_policies
where schemaname = 'public'
  and tablename in ('service_events', 'service_event_employees',
                    'half_day_records', 'absences', 'generated_undertimes',
                    'paid_rest_records')
order by tablename, policyname;

select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('service_events', 'service_event_employees',
                     'half_day_records', 'paid_rest_records')
order by table_name, grantee, privilege_type;

-- 6. Legacy WAIS system absences without upload provenance. Aggregate only;
-- use the last two years for a bounded preflight. Expand the window if older
-- dates may be granted Paid Rest.
select count(*) as unsourced_system_absences,
       min(a.work_date) as oldest_affected_date, max(a.work_date) as newest_affected_date
from public.absences a
where a.workspace = 'WAIS' and a.source_type = 'system_generated'
  and not a.is_deleted and a.source_file_id is null
  and a.work_date >= current_date - 730;

-- 7. WAIS source-lineage issue counts, limited to the same date window.
-- A source from another workspace is reported explicitly. No employee names
-- or IDs are returned.
select issue, count(*) as affected_records,
       min(work_date) as oldest_affected_date, max(work_date) as newest_affected_date
from (
  select a.work_date,
    case
      when a.source_file_id is null then 'missing_source_id'
      when f.id is null then 'source_upload_missing'
      when f.workspace is distinct from 'WAIS' then 'source_upload_wrong_workspace'
      when f.is_deleted then 'source_upload_deleted'
      when d.id is not null and d.source_file_id is distinct from a.source_file_id then 'active_daily_source_mismatch'
    end as issue
  from public.absences a
  left join public.uploaded_files f on f.id::text = a.source_file_id::text
  left join public.main_daily_attendance d on d.workspace = 'WAIS'
    and d.employee_id = a.employee_id and d.work_date = a.work_date and not d.is_deleted
  where a.workspace = 'WAIS' and a.source_type = 'system_generated'
    and not a.is_deleted and a.work_date >= current_date - 730
) lineage
where issue is not null
group by issue order by issue;

-- 8. Pre-069 APP exception provenance. This checks only source links already
-- stored by existing tables; it cannot establish on-time punch provenance.
-- paid_rest_upload_punches is intentionally not referenced because 069 has
-- not been installed. Results are aggregate counts with no employee details.
select source_table, issue, count(*) as affected_records,
       min(work_date) as oldest_affected_date, max(work_date) as newest_affected_date
from (
  select 'late_records'::text as source_table, l.work_date,
    case when nullif(l.source_file_id,'') is null then 'missing_source_id'
         when f.id is null then 'source_upload_missing'
         when f.workspace is distinct from 'APP' then 'source_upload_wrong_workspace'
         when f.is_deleted then 'source_upload_deleted' end as issue
  from public.late_records l left join public.uploaded_files f on f.id::text=l.source_file_id
  where l.workspace='APP' and not l.is_deleted and l.work_date>=current_date-730
  union all
  select 'generated_undertimes',u.work_date,
    case when nullif(u.source_file_id,'') is null then 'missing_source_id'
         when f.id is null then 'source_upload_missing'
         when f.workspace is distinct from 'APP' then 'source_upload_wrong_workspace'
         when f.is_deleted then 'source_upload_deleted' end
  from public.generated_undertimes u left join public.uploaded_files f on f.id::text=u.source_file_id
  where u.workspace='APP' and not u.is_deleted and u.work_date>=current_date-730
  union all
  select 'half_day_records',h.work_date,
    case when h.source_file_id is null then 'missing_source_id'
         when f.id is null then 'source_upload_missing'
         when f.workspace is distinct from 'APP' then 'source_upload_wrong_workspace'
         when f.is_deleted then 'source_upload_deleted' end
  from public.half_day_records h left join public.uploaded_files f on f.id=h.source_file_id
  where h.workspace='APP' and h.source_type='attendance_upload' and not h.is_deleted
    and h.work_date>=current_date-730
) app_lineage
where issue is not null
group by source_table,issue order by source_table,issue;

-- 9. Existing prerequisite RPC signatures, owners, explicit ACL entries,
-- and effective EXECUTE privileges. has_function_privilege includes PUBLIC
-- and role membership. Explicit ACLs and PostgreSQL default ACLs are separate.
-- Only functions already present are returned. save_itc_attendance_upload may
-- be absent before 069; 069 intends authenticated EXECUTE for that atomic RPC
-- and create_generated_half_day, while its internal punch helper stays private.
with target_functions as (
  select p.*, pg_catalog.pg_get_function_identity_arguments(p.oid) as identity_args,
         pg_catalog.pg_get_userbyid(p.proowner) as owner_name
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in (
    'create_generated_half_day','import_main_attendance','save_itc_attendance_upload',
    'delete_main_attendance_upload','reconcile_main_service_day',
    'reconcile_itc_service_attendance_053','create_service_event','update_service_event',
    'cancel_service_event','delete_service_event','restore_service_event')
), acl_entries as (
  select p.oid, array_agg(
    coalesce(r.rolname,'PUBLIC')||':'||a.privilege_type||case when a.is_grantable then ':grantable' else '' end
    order by coalesce(r.rolname,'PUBLIC'),a.privilege_type) as acl_entries
  from target_functions p
  cross join lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
  left join pg_catalog.pg_roles r on r.oid=a.grantee
  group by p.oid
)
select p.proname, p.identity_args as signature, p.owner_name,
       p.proacl is not null as has_explicit_acl,
       case when p.proacl is null then array[]::text[] else coalesce(a.acl_entries,array[]::text[]) end as explicit_acl_entries,
       case when p.proacl is null then coalesce(a.acl_entries,array[]::text[]) else array[]::text[] end as default_acl_entries,
       r.rolname as checked_role,
       pg_catalog.has_function_privilege(r.rolname,p.oid,'EXECUTE') as effective_execute
from target_functions p
left join acl_entries a on a.oid=p.oid
cross join pg_catalog.pg_roles r
where r.rolname in ('authenticated','anon','service_role')
order by p.proname,p.identity_args,r.rolname;
