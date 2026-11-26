-- READ ONLY. Run only after a separately approved deployment of 069.
-- This file does not apply migrations, invoke business RPCs, or repair data.
-- Required objects: every value should be non-NULL after migration 069.
select pg_catalog.to_regclass('public.paid_rest_records') as paid_rest_records,
       pg_catalog.to_regclass('public.paid_rest_effects') as paid_rest_effects,
       pg_catalog.to_regclass('public.paid_rest_upload_punches') as paid_rest_upload_punches,
       pg_catalog.to_regclass('public.itc_attendance_upload_requests') as itc_attendance_upload_requests;

select n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and (c.relname like 'paid_rest%' or c.relname='itc_attendance_upload_requests')
order by c.relname;

select schemaname,tablename,policyname,roles,cmd,qual,with_check
from pg_catalog.pg_policies
where schemaname='public' and (tablename like 'paid_rest%' or tablename='itc_attendance_upload_requests')
order by tablename,policyname;

select grantee,table_name,privilege_type
from information_schema.role_table_grants
where table_schema='public' and (table_name like 'paid_rest%' or table_name='itc_attendance_upload_requests')
order by table_name,grantee,privilege_type;

select p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid) arguments,
       p.prosecdef,p.proconfig,p.proacl,
       pg_catalog.pg_get_functiondef(p.oid) definition
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid=p.pronamespace
where n.nspname='public'
  and (p.proname like '%paid_rest%' or p.proname in
    ('create_generated_half_day','record_itc_upload_punches',
     'save_itc_attendance_upload','protect_app_exemption_late_link'))
order by p.proname,arguments;

-- Effective EXECUTE includes implicit PUBLIC privileges and role inheritance.
-- The internal punch helper and trigger function must deny anon/authenticated;
-- only the scoped entry-point RPCs should be callable by authenticated users.
select p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid) as arguments,
       pg_catalog.pg_get_userbyid(p.proowner) as owner_name,
       r.rolname as checked_role,
       pg_catalog.has_function_privilege(r.rolname,p.oid,'EXECUTE') as effective_execute
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid=p.pronamespace
cross join pg_catalog.pg_roles r
where n.nspname='public' and r.rolname in ('anon','authenticated','service_role')
  and p.proname in ('create_paid_rest_records','update_paid_rest_record',
    'revoke_paid_rest_record','save_itc_attendance_upload',
    'record_itc_upload_punches','create_generated_half_day','reconcile_paid_rest_day',
    'paid_rest_require_hr','paid_rest_eligible','paid_rest_source_live',
    'protect_app_exemption_late_link')
order by p.proname,arguments,r.rolname;

select c.relname,t.tgname,pg_catalog.pg_get_triggerdef(t.oid) definition
from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid=t.tgrelid
join pg_catalog.pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and not t.tgisinternal
  and (t.tgname like '%paid_rest%' or t.tgname='protect_app_exemption_late_link'
    or c.relname like 'paid_rest%')
order by c.relname,t.tgname;

-- Every query below should return zero rows except the HR-review summary.
select workspace,employee_id,rest_date,count(*) active_count
from public.paid_rest_records where status='active'
group by workspace,employee_id,rest_date having count(*)>1;

select p.id,p.workspace,p.employee_id,p.rest_date
from public.paid_rest_records p
join public.service_events s on s.id=p.service_event_id
join public.employees e on e.id=p.employee_id
where p.status='active' and (
  s.workspace is distinct from p.workspace or e.workspace is distinct from p.workspace
  or s.is_deleted or s.status<>'completed' or s.service_end is null or s.service_end>now()
  or s.service_start>=s.service_end
  or (s.service_start at time zone 'Asia/Manila')::date>=p.rest_date
  or (s.service_end at time zone 'Asia/Manila')::date<>p.rest_date
  or (s.service_end at time zone 'Asia/Manila')::time>=time '08:00'
  or extract(dow from p.rest_date)=0
  or not exists(select 1 from public.service_event_employees m where m.service_event_id=p.service_event_id
    and m.employee_id=p.employee_id and m.workspace=p.workspace));

select f.id,f.paid_rest_id,f.workspace,f.employee_id
from public.paid_rest_effects f join public.paid_rest_records p on p.id=f.paid_rest_id
where f.workspace<>p.workspace or f.employee_id<>p.employee_id;

select workspace,rest_date,count(*) as pending_hr_afternoon_reviews
from public.paid_rest_records where status='active' and afternoon_review_required
group by workspace,rest_date order by workspace,rest_date;

-- Should return zero: APP punch provenance may remain after upload deletion,
-- but its source and employee must still belong to APP/ITC.
select count(*) as invalid_app_punch_links
from public.paid_rest_upload_punches q
left join public.uploaded_files f on f.id=q.source_file_id
left join public.employees e on e.id=q.employee_id
where q.workspace is distinct from 'APP' or f.workspace is distinct from 'APP'
  or e.workspace is distinct from 'APP' or e.hr_scope is distinct from 'ITC';

-- Should return zero: an actionable or reviewed exemption must not be linked
-- to a Late record suppressed by an active Paid Rest effect.
select count(*) as suppressed_lates_with_linked_exemptions
from public.paid_rest_effects x
join public.exemptions e on e.late_record_id=x.row_id::bigint
where x.table_name='late_records' and x.effect_kind='suppression'
  and x.restored_at is null;

-- Active suppression effects must retain a live source upload. A legacy
-- unsourced WAIS absence must never be accepted as verified provenance.
select x.id as effect_id,x.workspace,x.table_name,x.row_id,
       x.original_row->>'source_file_id' as original_source_file_id
from public.paid_rest_effects x
left join public.uploaded_files f on f.id::text = coalesce(
  nullif(x.original_row->>'source_file_id',''),
  nullif(x.original_row->>'source_file_id_text',''))
where x.restored_at is null and x.effect_kind='suppression'
  and (f.id is null or f.workspace is distinct from x.workspace or f.is_deleted);

-- Review flags are advisory. A row with no verified afternoon check-in and
-- no manual afternoon Half-Day must remain flagged for HR review.
select p.id,p.workspace,p.employee_id,p.rest_date
from public.paid_rest_records p
where p.status='active' and not p.afternoon_review_required
  and not exists(select 1 from public.half_day_records h
    where h.workspace=p.workspace and h.employee_id=p.employee_id
      and h.work_date=p.rest_date and h.absent_period='afternoon'
      and h.source_type='manual' and not h.is_deleted)
  and not exists(select 1 from public.paid_rest_upload_punches q
    join public.uploaded_files f on f.id=q.source_file_id
    where p.workspace='APP' and q.employee_id=p.employee_id
      and q.work_date=p.rest_date and f.workspace='APP' and not f.is_deleted
      and q.time_in>=case when extract(dow from p.rest_date)=6
        then time '11:15' else time '13:00' end)
  and not exists(select 1 from public.main_daily_attendance d
    join public.uploaded_files f on f.id=d.source_file_id
    where p.workspace='WAIS' and d.workspace='WAIS' and d.employee_id=p.employee_id
      and d.work_date=p.rest_date and not d.is_deleted
      and f.workspace='WAIS' and not f.is_deleted
      and d.first_in>=case when extract(dow from p.rest_date)=6
        then time '11:15' else time '13:00' end);
