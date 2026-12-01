-- NOT READY FOR EXECUTION. Review draft after 079; never run automatically.
-- A suspension date is effective only when its date row is effective. The parent
-- schedule span is never used as attendance coverage.
begin;

create table public.suspensions (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  workspace text not null check (workspace in ('APP','WAIS')),
  hr_scope text not null check (hr_scope in ('ITC','MAIN')),
  schedule_mode text not null check (schedule_mode in ('range','multiple')),
  reason text not null check (nullif(btrim(reason),'') is not null),
  offense_number integer not null check (offense_number > 0),
  memo_reference text,
  authorized_by text not null check (nullif(btrim(authorized_by),'') is not null),
  approved_by text not null check (nullif(btrim(approved_by),'') is not null),
  create_request_id uuid unique,
  create_payload jsonb,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  cancellation_reason text,
  is_deleted boolean not null default false,
  deleted_by uuid references auth.users(id),
  deleted_at timestamptz,
  deleted_effective_dates date[],
  constraint suspension_scope_pair check ((workspace='APP' and hr_scope='ITC') or (workspace='WAIS' and hr_scope='MAIN')),
  constraint suspension_create_identity check (create_request_id is not null and create_payload is not null)
);
create index suspension_scope_idx on public.suspensions(workspace,hr_scope,employee_id,created_at desc) where not is_deleted;

create table public.suspension_dates (
  id uuid primary key default gen_random_uuid(),
  suspension_id uuid not null references public.suspensions(id),
  employee_id uuid not null references public.employees(id),
  work_date date not null check (extract(dow from work_date) between 1 and 6),
  state text not null default 'effective' check (state in ('effective','cancelled')),
  review_required boolean not null default false,
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  unique(suspension_id,work_date)
);
-- The unique index is the final concurrency gate for different RPC calls.
create unique index suspension_one_effective_employee_day on public.suspension_dates(employee_id,work_date) where state='effective';
create index suspension_dates_schedule_idx on public.suspension_dates(work_date,suspension_id) where state='effective';

-- Each suppressed exception retains its exact proposed row and upload identity.
-- Both pre-existing rows and later INSERTs are recorded; callers cannot write it.
create table public.suspension_effects (
  id bigint generated always as identity primary key,
  suspension_date_id uuid not null references public.suspension_dates(id),
  employee_id uuid not null references public.employees(id),
  workspace text not null check (workspace in ('APP','WAIS')),
  work_date date not null,
  table_name text not null check (table_name in ('absences','late_records','generated_undertimes','half_day_records')),
  row_id text not null,
  effect_kind text not null check (effect_kind in ('existing','prevented')),
  original_row jsonb not null,
  source_file_id text,
  recorded_at timestamptz not null default clock_timestamp(),
  reconciled_at timestamptz
);
create unique index suspension_active_effect_identity on public.suspension_effects
  (suspension_date_id,table_name,row_id,effect_kind) where reconciled_at is null;
create index suspension_effects_day on public.suspension_effects(employee_id,work_date,recorded_at desc)
  where reconciled_at is null;

-- MAIN keeps raw punches and the pre-Suspension derived flags separately.
alter table public.main_daily_attendance
  add column suspension_date_id uuid references public.suspension_dates(id),
  add column suspension_original_metrics jsonb;

alter table public.suspensions enable row level security;
alter table public.suspension_dates enable row level security;
alter table public.suspension_effects enable row level security;
revoke all on public.suspensions,public.suspension_dates,public.suspension_effects from public,anon,authenticated;
grant select on public.suspensions,public.suspension_dates to authenticated;
create policy suspension_hr_read on public.suspensions for select to authenticated using (
  auth.uid() is not null and public.attendance_role()='HR'
  and workspace=public.attendance_workspace() and hr_scope=public.attendance_hr_scope() and not is_deleted);
create policy suspension_dates_hr_read on public.suspension_dates for select to authenticated using (
  auth.uid() is not null and public.attendance_role()='HR'
  and exists(select 1 from public.suspensions s where s.id=suspension_id
    and s.workspace=public.attendance_workspace() and s.hr_scope=public.attendance_hr_scope() and not s.is_deleted));

-- Existing audit SELECT/INSERT policies are permissive for ordinary events.
-- Suspension payloads contain confidential disciplinary reasons; narrow only
-- that entity without changing access to unrelated audit entries.
drop policy if exists "audit_logs: authenticated can read" on public.audit_logs;
create policy "audit_logs: authenticated can read" on public.audit_logs
  for select to authenticated using (
    entity<>'suspension' or (auth.uid() is not null and public.attendance_role()='HR'
      and workspace=public.attendance_workspace()
      and (payload->>'hr_scope')=public.attendance_hr_scope()
      and coalesce((workspace='APP' and public.attendance_hr_scope()='ITC')
        or (workspace='WAIS' and public.attendance_hr_scope()='MAIN'),false)));
drop policy if exists "audit_logs: authenticated can insert" on public.audit_logs;
create policy "audit_logs: authenticated can insert" on public.audit_logs
  for insert to authenticated with check (workspace in ('APP','WAIS') and entity<>'suspension');

create function public.suspension_require_hr() returns void language plpgsql security definer set search_path='' as $$
declare v_role text; v_workspace text; v_scope text;
begin
  v_role:=public.attendance_role(); v_workspace:=public.attendance_workspace(); v_scope:=public.attendance_hr_scope();
  if auth.uid() is null or v_role is null or v_workspace is null or v_scope is null
    or v_role<>'HR' or not coalesce((v_workspace='APP' and v_scope='ITC') or (v_workspace='WAIS' and v_scope='MAIN'),false)
  then raise exception 'Suspension access denied'; end if;
end $$;

-- Legacy names are usable only when exactly one employee in the same authorized
-- workspace/scope owns the normalized name. Never select one of duplicate IDs.
create function public.suspension_legacy_name_matches(p_employee_id uuid,p_workspace text,p_name text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_matches integer; v_intended boolean;
begin
  if p_workspace not in ('APP','WAIS') or p_employee_id is null
    or nullif(public.employee_name_key(p_name),'') is null then return false; end if;
  select count(distinct e.id),coalesce(bool_or(e.id=p_employee_id),false)
    into v_matches,v_intended from public.employees e
    where e.workspace=p_workspace and not e.is_deleted
      and e.hr_scope=case when p_workspace='APP' then 'ITC' else 'MAIN' end
      and (public.employee_name_key(e.full_name)=public.employee_name_key(p_name)
        or public.employee_name_key(e.attendance_name)=public.employee_name_key(p_name));
  if v_intended and v_matches>1 then
    raise exception 'Ambiguous legacy attendance identity requires HR review'; end if;
  return v_intended and v_matches=1;
end $$;

create function public.suspension_record_effect(p_date_id uuid,p_table text,p_row jsonb,p_kind text)
returns void language plpgsql security definer set search_path='' as $$
declare v_date public.suspension_dates%rowtype; v_workspace text;
begin
  select sd.* into v_date from public.suspension_dates sd where sd.id=p_date_id and sd.state='effective';
  select s.workspace into v_workspace from public.suspensions s where s.id=v_date.suspension_id and not s.is_deleted;
  if v_date.id is null or v_workspace is null or p_table not in
    ('absences','late_records','generated_undertimes','half_day_records')
    or p_kind not in ('existing','prevented') or nullif(p_row->>'id','') is null
    or p_row->>'workspace' is distinct from v_workspace
    or p_row->>'work_date' is distinct from v_date.work_date::text
  then raise exception 'Invalid Suspension attendance effect'; end if;
  insert into public.suspension_effects(suspension_date_id,employee_id,workspace,work_date,
    table_name,row_id,effect_kind,original_row,source_file_id)
  values(p_date_id,v_date.employee_id,v_workspace,v_date.work_date,p_table,p_row->>'id',p_kind,
    p_row,nullif(p_row->>'source_file_id',''))
  on conflict(suspension_date_id,table_name,row_id,effect_kind) where reconciled_at is null do update
    set original_row=excluded.original_row,source_file_id=excluded.source_file_id,
        recorded_at=clock_timestamp(),reconciled_at=null;
end $$;

create function public.active_suspension_count() returns integer language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
  perform public.suspension_require_hr();
  select count(distinct sd.employee_id) into v_count from public.suspension_dates sd
    join public.suspensions s on s.id=sd.suspension_id
    where sd.work_date=(now() at time zone 'Asia/Manila')::date and sd.state='effective'
      and s.workspace=public.attendance_workspace() and s.hr_scope=public.attendance_hr_scope()
      and not s.is_deleted;
  return v_count;
end $$;

-- An impact preview is advisory. save_suspension rechecks everything under
-- employee/day locks inside its own transaction.
create function public.suspension_impact(p_employee_id uuid,p_dates date[],p_exclude_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d date; v_workspace text; v_scope text; details jsonb:='[]'::jsonb; conflicts jsonb;
begin
  perform public.suspension_require_hr();
  v_workspace:=public.attendance_workspace(); v_scope:=public.attendance_hr_scope();
  if p_employee_id is null or p_dates is null or cardinality(p_dates)=0
    or not exists(select 1 from public.employees e where e.id=p_employee_id and e.workspace=v_workspace
      and e.hr_scope=v_scope and not e.is_deleted and (e.employment_status='active'
        or exists(select 1 from public.suspensions s where s.id=p_exclude_id and s.employee_id=e.id
          and s.workspace=v_workspace and s.hr_scope=v_scope and not s.is_deleted)))
  then raise exception 'Active employee in your scope required'; end if;
  for d in select distinct x from unnest(p_dates) x order by x loop
    if d is null or extract(dow from d) not between 1 and 6 then raise exception 'Scheduled working dates required'; end if;
    conflicts:=jsonb_build_object(
      'date',d,
      'suspension',exists(select 1 from public.suspension_dates sd where sd.employee_id=p_employee_id and sd.work_date=d
        and sd.state='effective' and sd.suspension_id is distinct from p_exclude_id),
      'leave',exists(select 1 from public.leave_requests l where l.employee_id=p_employee_id and l.workspace=v_workspace
        and l.leave_date=d and l.status in ('pending','approved') and not l.is_deleted),
      'service',exists(select 1 from public.service_event_employees se join public.service_events s on s.id=se.service_event_id
        where se.employee_id=p_employee_id and s.workspace=v_workspace and s.status<>'cancelled' and not s.is_deleted
          and d between (s.service_start at time zone 'Asia/Manila')::date
          and coalesce((s.service_end at time zone 'Asia/Manila')::date,d)),
      'paid_rest',exists(select 1 from public.paid_rest_records pr where pr.employee_id=p_employee_id and pr.workspace=v_workspace
        and pr.rest_date=d and pr.status='active'),
      'exemption',exists(select 1 from public.exemptions x where x.employee_id=p_employee_id and x.workspace=v_workspace
        and x.work_date=d and x.approval_status in ('pending','approved') and not x.is_deleted),
      'manual_absence',exists(select 1 from public.absences a where a.workspace=v_workspace
        and a.work_date=d and a.source_type='manual' and not a.is_deleted
        and (a.employee_id=p_employee_id or (a.employee_id is null and
          public.suspension_legacy_name_matches(p_employee_id,v_workspace,a.employee_name)))),
      'manual_half_day',exists(select 1 from public.half_day_records h where h.employee_id=p_employee_id
        and h.workspace=v_workspace and h.work_date=d and h.source_type='manual' and not h.is_deleted),
      'manual_undertime',exists(select 1 from public.manual_undertimes u where u.workspace=v_workspace and u.work_date=d
        and not u.is_deleted and (u.employee_id=p_employee_id or (u.employee_id is null and
          public.suspension_legacy_name_matches(p_employee_id,v_workspace,u.employee_name)))),
      'manual_late',exists(select 1 from public.manual_late_records l where l.workspace=v_workspace and l.work_date=d
        and not l.is_deleted and public.suspension_legacy_name_matches(p_employee_id,v_workspace,l.employee_name)),
      'generated_absences',(select count(*) from public.absences a where a.workspace=v_workspace
        and a.work_date=d and a.source_type='system_generated' and not a.is_deleted
        and (a.employee_id=p_employee_id or (a.employee_id is null and
          public.suspension_legacy_name_matches(p_employee_id,v_workspace,a.employee_name)))),
      'generated_lates',(select count(*) from public.late_records l where l.workspace=v_workspace
        and l.work_date=d and not l.is_deleted and (l.employee_id=p_employee_id or (l.employee_id is null
          and public.suspension_legacy_name_matches(p_employee_id,v_workspace,l.employee_name)))),
      'generated_undertimes',(select count(*) from public.generated_undertimes u where u.workspace=v_workspace
        and u.work_date=d and not u.is_deleted and (u.employee_id=p_employee_id or (u.employee_id is null
          and public.suspension_legacy_name_matches(p_employee_id,v_workspace,u.employee_name)))),
      'generated_half_days',(select count(*) from public.half_day_records h where h.employee_id=p_employee_id
        and h.workspace=v_workspace and h.work_date=d and h.source_type in ('attendance_upload','system_generated') and not h.is_deleted),
      'source_punches',(select count(*) from public.paid_rest_upload_punches p where p.employee_id=p_employee_id
        and p.work_date=d and v_workspace='APP'),
      'main_punches',(select count(*) from public.main_daily_attendance m where m.employee_id=p_employee_id
        and m.work_date=d and v_workspace='WAIS' and (m.first_in is not null or m.last_out is not null))
    );
    details:=details||jsonb_build_array(conflicts);
  end loop;
  return details;
end $$;

-- Shared suppression path for initial saves and confidential restoration.
create function public.suspension_apply_dates(p_id uuid,p_employee_id uuid,p_workspace text,p_dates date[])
returns void language plpgsql security definer set search_path='' as $$
declare d date; v_date_id uuid;
begin
  perform public.suspension_require_hr();
  if p_workspace is distinct from public.attendance_workspace() or not exists(
    select 1 from public.suspensions s where s.id=p_id and s.employee_id=p_employee_id
      and s.workspace=p_workspace and s.hr_scope=public.attendance_hr_scope() and not s.is_deleted)
  then raise exception 'Suspension attendance application denied'; end if;
  for d in select x from unnest(p_dates) x order by x loop
    insert into public.suspension_dates(suspension_id,employee_id,work_date,review_required)
      values(p_id,p_employee_id,d,
        exists(select 1 from public.paid_rest_upload_punches p where p_workspace='APP' and p.employee_id=p_employee_id and p.work_date=d)
        or exists(select 1 from public.main_daily_attendance m where p_workspace='WAIS' and m.employee_id=p_employee_id
          and m.work_date=d and (m.first_in is not null or m.last_out is not null)))
      on conflict(suspension_id,work_date) do update set state='effective',cancelled_by=null,cancelled_at=null,
        review_required=excluded.review_required returning id into v_date_id;
    perform public.suspension_record_effect(v_date_id,'absences',to_jsonb(a),'existing')
      from public.absences a where a.workspace=p_workspace and a.work_date=d
      and a.source_type='system_generated' and not a.is_deleted
      and (a.employee_id=p_employee_id or (a.employee_id is null and
        public.suspension_legacy_name_matches(p_employee_id,p_workspace,a.employee_name)));
    perform public.suspension_record_effect(v_date_id,'late_records',to_jsonb(l),'existing')
      from public.late_records l where l.workspace=p_workspace and l.work_date=d and not l.is_deleted
      and (l.employee_id=p_employee_id or (l.employee_id is null and
        public.suspension_legacy_name_matches(p_employee_id,p_workspace,l.employee_name)));
    perform public.suspension_record_effect(v_date_id,'generated_undertimes',to_jsonb(u),'existing')
      from public.generated_undertimes u where u.workspace=p_workspace and u.work_date=d and not u.is_deleted
      and (u.employee_id=p_employee_id or (u.employee_id is null and
        public.suspension_legacy_name_matches(p_employee_id,p_workspace,u.employee_name)));
    perform public.suspension_record_effect(v_date_id,'half_day_records',to_jsonb(h),'existing')
      from public.half_day_records h where h.employee_id=p_employee_id and h.workspace=p_workspace
      and h.work_date=d and h.source_type in ('attendance_upload','system_generated') and not h.is_deleted;
    update public.absences set is_deleted=true,deleted_at=now(),deleted_by=auth.uid(),deleted_reason='covered_by_suspension'
      where workspace=p_workspace and work_date=d and source_type='system_generated' and not is_deleted
        and (employee_id=p_employee_id or (employee_id is null and
          public.suspension_legacy_name_matches(p_employee_id,p_workspace,employee_name)));
    update public.late_records set is_deleted=true,deleted_at=now(),deleted_by=auth.uid(),deleted_reason='covered_by_suspension'
      where workspace=p_workspace and work_date=d and not is_deleted and
        (employee_id=p_employee_id or (employee_id is null and
          public.suspension_legacy_name_matches(p_employee_id,p_workspace,employee_name)));
    update public.generated_undertimes set is_deleted=true,deleted_at=now(),deleted_by=auth.uid(),deleted_reason='covered_by_suspension'
      where workspace=p_workspace and work_date=d and not is_deleted and
        (employee_id=p_employee_id or (employee_id is null and
          public.suspension_legacy_name_matches(p_employee_id,p_workspace,employee_name)));
    update public.half_day_records set is_deleted=true,deleted_at=now(),deleted_by=auth.uid(),deleted_reason='covered_by_suspension'
      where employee_id=p_employee_id and workspace=p_workspace and work_date=d
        and source_type in ('attendance_upload','system_generated') and not is_deleted;
    update public.main_daily_attendance set updated_at=now()
      where p_workspace='WAIS' and employee_id=p_employee_id and work_date=d and not is_deleted;
  end loop;
end $$;

create function public.save_suspension(p_id uuid,p_employee_id uuid,p_schedule_mode text,p_dates date[],
  p_reason text,p_offense_number integer,p_memo_reference text,p_authorized_by text,p_approved_by text,
  p_confirm_impact boolean,p_request_id uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare v_workspace text; v_scope text; v_id uuid; v_date_id uuid; d date; impact jsonb; item jsonb; v_today date;
  v_payload jsonb; v_existing public.suspensions%rowtype;
begin
  perform public.suspension_require_hr();
  v_workspace:=public.attendance_workspace(); v_scope:=public.attendance_hr_scope();
  v_today:=(now() at time zone 'Asia/Manila')::date;
  if p_schedule_mode not in ('range','multiple') or p_schedule_mode is null
    or p_dates is null or cardinality(p_dates)=0 or array_position(p_dates,null) is not null
    or cardinality(p_dates)<>(select count(distinct x) from unnest(p_dates) x)
    or nullif(btrim(p_reason),'') is null or p_offense_number is null or p_offense_number<1
    or nullif(btrim(p_authorized_by),'') is null or nullif(btrim(p_approved_by),'') is null
    or length(p_reason)>4000 or length(coalesce(p_memo_reference,''))>200
  then raise exception 'Valid suspension fields and distinct dates required'; end if;
  if p_id is null then
    if p_request_id is null then raise exception 'Create request identity required'; end if;
    v_payload:=jsonb_build_object('employee',p_employee_id,'mode',p_schedule_mode,
      'dates',(select jsonb_agg(x order by x) from unnest(p_dates) x),
      'reason',btrim(p_reason),'offense',p_offense_number,
      'memo',nullif(btrim(p_memo_reference),''),'authorized',btrim(p_authorized_by),
      'approved',btrim(p_approved_by));
    perform pg_advisory_xact_lock(hashtextextended('suspension-request:'||p_request_id::text,0));
    select * into v_existing from public.suspensions where create_request_id=p_request_id for update;
    if found then
      if v_existing.workspace<>v_workspace or v_existing.hr_scope<>v_scope
        or v_existing.create_payload<>v_payload or v_existing.is_deleted
      then raise exception 'Create request identity conflicts with an existing Suspension'; end if;
      return v_existing.id;
    end if;
  end if;
  perform 1 from public.employees e where e.id=p_employee_id and e.workspace=v_workspace
    and e.hr_scope=v_scope and not e.is_deleted and e.employment_status='active' for update;
  if not found then raise exception 'Active employee in your scope required'; end if;
  if p_id is not null then
    perform 1 from public.suspensions s where s.id=p_id and s.employee_id=p_employee_id
      and s.workspace=v_workspace and s.hr_scope=v_scope and not s.is_deleted and s.cancelled_at is null for update;
    if not found then raise exception 'Suspension edit denied'; end if;
    if exists(select 1 from public.suspension_dates sd where sd.suspension_id=p_id
      and sd.state='cancelled' and sd.work_date=any(p_dates))
    then raise exception 'Cancelled dates require a separate authorized restoration'; end if;
    if exists(select 1 from public.suspension_dates sd where sd.suspension_id=p_id
      and sd.state='effective' and sd.work_date<=v_today and not sd.work_date=any(p_dates))
    then raise exception 'Served dates require a separate authorized historical correction'; end if;
  end if;
  if p_schedule_mode='range' and exists(
    select 1 from generate_series((select min(x) from unnest(p_dates) x),
      (select max(x) from unnest(p_dates) x),interval '1 day') g
    where extract(dow from g) between 1 and 6 and g::date<>all(p_dates))
  then raise exception 'Date Range must include every scheduled working date'; end if;
  for d in select x from (
    select unnest(p_dates) as x
    union select sd.work_date from public.suspension_dates sd
      where sd.suspension_id=p_id and sd.state='effective' and sd.work_date>v_today
        and sd.work_date<>all(p_dates)
  ) affected order by x loop
    if not pg_try_advisory_xact_lock(hashtextextended('suspension:'||p_employee_id::text||':'||d::text,0))
    then raise exception 'Attendance day % is busy; retry Suspension save',d; end if;
  end loop;
  if p_id is not null and exists(select 1 from public.suspension_dates sd where sd.suspension_id=p_id
    and sd.state='effective' and sd.work_date>v_today and sd.work_date<>all(p_dates)
    and (exists(select 1 from public.suspension_effects fx where fx.suspension_date_id=sd.id
      and fx.reconciled_at is null)
      or exists(select 1 from public.paid_rest_upload_punches p where p.employee_id=p_employee_id and p.work_date=sd.work_date)
      or exists(select 1 from public.main_daily_attendance m where m.employee_id=p_employee_id and m.work_date=sd.work_date and not m.is_deleted)))
  then raise exception 'Future dates with attendance effects require authorized source-backed recovery'; end if;
  impact:=public.suspension_impact(p_employee_id,p_dates,p_id);
  for item in select value from jsonb_array_elements(impact) loop
    if v_workspace='WAIS' and exists(select 1 from public.main_daily_attendance m
      where m.employee_id=p_employee_id and m.work_date=(item->>'date')::date and not m.is_deleted
        and (m.checkout_source='manual' or m.first_in_source='manual'
          or m.manual_checkout_by is not null or m.manual_first_in_by is not null))
    then raise exception 'Manual MAIN punch correction on %; resolve manually',item->>'date'; end if;
    if (item->>'suspension')::boolean or (item->>'leave')::boolean or (item->>'service')::boolean
      or (item->>'paid_rest')::boolean or (item->>'exemption')::boolean
      or (item->>'manual_absence')::boolean or (item->>'manual_half_day')::boolean
      or (item->>'manual_undertime')::boolean or (item->>'manual_late')::boolean
    then raise exception 'Conflicting authorized record on %. Resolve it before saving suspension',item->>'date'; end if;
    if not coalesce(p_confirm_impact,false) and (
      (item->>'generated_absences')::integer+(item->>'generated_lates')::integer
      +(item->>'generated_undertimes')::integer+(item->>'generated_half_days')::integer
      +(item->>'source_punches')::integer+(item->>'main_punches')::integer)>0
    then raise exception 'Attendance impact confirmation required for %',item->>'date'; end if;
  end loop;
  if p_id is null then
    insert into public.suspensions(employee_id,workspace,hr_scope,schedule_mode,reason,offense_number,
      memo_reference,authorized_by,approved_by,create_request_id,create_payload,created_by,updated_by)
    values(p_employee_id,v_workspace,v_scope,p_schedule_mode,btrim(p_reason),p_offense_number,
      nullif(btrim(p_memo_reference),''),btrim(p_authorized_by),btrim(p_approved_by),
      p_request_id,v_payload,auth.uid(),auth.uid())
    returning id into v_id;
  else
    v_id:=p_id;
    update public.suspensions set schedule_mode=p_schedule_mode,reason=btrim(p_reason),offense_number=p_offense_number,
      memo_reference=nullif(btrim(p_memo_reference),''),authorized_by=btrim(p_authorized_by),
      approved_by=btrim(p_approved_by),updated_by=auth.uid(),updated_at=now() where id=v_id;
    update public.suspension_dates set state='cancelled',cancelled_by=auth.uid(),cancelled_at=now()
      where suspension_id=v_id and state='effective' and work_date<>all(p_dates) and work_date>v_today;
    update public.main_daily_attendance set suspension_date_id=null,updated_at=now()
      where employee_id=p_employee_id and work_date>v_today
        and suspension_date_id in (select id from public.suspension_dates where suspension_id=v_id and state='cancelled');
  end if;
  perform public.suspension_apply_dates(v_id,p_employee_id,v_workspace,p_dates);
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(v_workspace,auth.uid(),'suspension',v_id::text,case when p_id is null then 'create' else 'update' end,
      jsonb_build_object('dates',p_dates,'impact',impact,'hr_scope',v_scope));
  return v_id;
end $$;

-- The client must show this date-level summary and return it unchanged. The
-- write RPC recomputes it under locks, so a stale preview cannot be accepted.
create function public.suspension_correction_impact(p_id uuid,p_dates date[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.suspensions%rowtype; d date; v_result jsonb:='[]'::jsonb;
begin
  perform public.suspension_require_hr();
  if p_dates is null or cardinality(p_dates)=0 or array_position(p_dates,null) is not null
    or cardinality(p_dates)<>(select count(distinct x) from unnest(p_dates) x)
  then raise exception 'Distinct correction dates required'; end if;
  select * into s from public.suspensions where id=p_id and workspace=public.attendance_workspace()
    and hr_scope=public.attendance_hr_scope() and not is_deleted;
  if s.id is null then raise exception 'Suspension correction denied'; end if;
  for d in select x from unnest(p_dates) x order by x loop
    if not exists(
      select 1 from public.suspension_dates sd where sd.suspension_id=p_id and sd.work_date=d and sd.state='effective')
    then raise exception 'No effective Suspension date on %',d; end if;
    v_result:=v_result||jsonb_build_array(jsonb_build_object(
      'date',d,
      'existing_records',(select count(*) from public.suspension_effects fx
        join public.suspension_dates sd on sd.id=fx.suspension_date_id
        where sd.suspension_id=p_id and fx.employee_id=s.employee_id and fx.work_date=d and fx.effect_kind='existing'
          and fx.reconciled_at is null),
      'prevented_records',(select count(*) from public.suspension_effects fx
        join public.suspension_dates sd on sd.id=fx.suspension_date_id
        where sd.suspension_id=p_id and fx.employee_id=s.employee_id and fx.work_date=d and fx.effect_kind='prevented'
          and fx.reconciled_at is null),
      'source_files',coalesce((select jsonb_agg(distinct fx.source_file_id) from public.suspension_effects fx
        join public.suspension_dates sd on sd.id=fx.suspension_date_id
        where sd.suspension_id=p_id and fx.employee_id=s.employee_id and fx.work_date=d and fx.reconciled_at is null
          and fx.source_file_id is not null),'[]'::jsonb),
      'app_punches',(select count(*) from public.paid_rest_upload_punches p
        where s.workspace='APP' and p.employee_id=s.employee_id and p.work_date=d),
      'main_punches',(select count(*) from public.main_daily_attendance m
        where s.workspace='WAIS' and m.employee_id=s.employee_id and m.work_date=d
          and not m.is_deleted and (m.first_in is not null or m.last_out is not null))
    ));
  end loop;
  return v_result;
end $$;

-- Corrections remove only explicitly selected served dates. A source snapshot
-- is restored only when its upload is still live and remains the latest source
-- for that employee/date. Missing provenance is a manual HR resolution case.
create function public.correct_suspension_dates(p_id uuid,p_dates date[],p_reason text,
  p_confirm_impact boolean,p_expected_impact jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.suspensions%rowtype; sd public.suspension_dates%rowtype;
  fx public.suspension_effects%rowtype; d date; v_impact jsonb; v_conflicts jsonb; item jsonb;
  v_latest_source text; v_restored text; v_snapshot jsonb; v_half public.half_day_records%rowtype;
  v_columns text; v_values text; v_active_row boolean; v_current jsonb;
begin
  perform public.suspension_require_hr();
  if nullif(btrim(p_reason),'') is null or length(p_reason)>4000
    or not coalesce(p_confirm_impact,false) or p_expected_impact is null
  then raise exception 'Correction reason, impact summary and explicit HR confirmation required'; end if;
  select * into s from public.suspensions where id=p_id and workspace=public.attendance_workspace()
    and hr_scope=public.attendance_hr_scope() and not is_deleted;
  if s.id is null then raise exception 'Suspension correction denied'; end if;
  perform 1 from public.employees e where e.id=s.employee_id and e.workspace=s.workspace
    and e.hr_scope=s.hr_scope and not e.is_deleted for update;
  if not found then raise exception 'Employee outside authorized scope'; end if;
  select * into s from public.suspensions where id=p_id and workspace=public.attendance_workspace()
    and hr_scope=public.attendance_hr_scope() and not is_deleted for update;
  if s.id is null then raise exception 'Suspension correction denied'; end if;
  if p_dates is null or cardinality(p_dates)=0 or array_position(p_dates,null) is not null
    or cardinality(p_dates)<>(select count(distinct x) from unnest(p_dates) x)
  then raise exception 'Distinct correction dates required'; end if;
  for d in select x from unnest(p_dates) x order by x loop
    if not pg_try_advisory_xact_lock(hashtextextended('suspension:'||s.employee_id::text||':'||d::text,0))
    then raise exception 'Attendance day % is busy; retry correction',d; end if;
    select * into sd from public.suspension_dates where suspension_id=p_id and employee_id=s.employee_id
      and work_date=d and state='effective' for update;
    if sd.id is null then raise exception 'No effective Suspension date on %',d; end if;
  end loop;
  v_impact:=public.suspension_correction_impact(p_id,p_dates);
  if v_impact is distinct from p_expected_impact then
    raise exception 'Suspension attendance impact changed; review the updated dates before confirming'; end if;
  v_conflicts:=public.suspension_impact(s.employee_id,p_dates,p_id);
  for item in select value from jsonb_array_elements(v_conflicts) loop
    d:=(item->>'date')::date;
    select * into sd from public.suspension_dates where suspension_id=p_id and work_date=d;
    if (item->>'leave')::boolean or (item->>'service')::boolean or (item->>'paid_rest')::boolean
      or (item->>'exemption')::boolean or (item->>'manual_absence')::boolean
      or (item->>'manual_half_day')::boolean or (item->>'manual_undertime')::boolean
      or (item->>'manual_late')::boolean
    then raise exception 'Authorized or manual attendance conflict on %; resolve manually',d; end if;
    if s.workspace='WAIS' and exists(select 1 from public.main_daily_attendance m
      where m.employee_id=s.employee_id and m.work_date=d and not m.is_deleted
        and (m.checkout_source='manual' or m.first_in_source='manual'
          or m.manual_checkout_by is not null or m.manual_first_in_by is not null))
    then raise exception 'Manual MAIN punch correction on %; resolve manually',d; end if;
    -- An untraceable effect cannot be reconstructed from an Absence guess.
    if exists(select 1 from public.suspension_effects fx where fx.suspension_date_id=sd.id and fx.employee_id=s.employee_id
      and fx.work_date=d and fx.reconciled_at is null and fx.source_file_id is null)
    then raise exception 'Missing original attendance provenance on %; manual HR resolution required',d; end if;
    if s.workspace='APP' and exists(select 1 from public.suspension_effects fx
      where fx.suspension_date_id=sd.id and fx.employee_id=s.employee_id and fx.work_date=d and fx.reconciled_at is null)
      and not exists(select 1 from public.paid_rest_upload_punches p
        join public.uploaded_files f on f.id=p.source_file_id and f.workspace='APP' and not f.is_deleted
        where p.employee_id=s.employee_id and p.work_date=d)
    then raise exception 'Missing original APP punches on %; manual HR resolution required',d; end if;
    if s.workspace='WAIS' and exists(select 1 from public.suspension_effects fx
      where fx.suspension_date_id=sd.id and fx.employee_id=s.employee_id and fx.work_date=d and fx.reconciled_at is null
        and fx.table_name<>'absences')
      and not exists(select 1 from public.main_daily_attendance m
        join public.uploaded_files f on f.id=m.source_file_id and f.workspace='WAIS' and not f.is_deleted
        where m.employee_id=s.employee_id and m.work_date=d and not m.is_deleted)
    then raise exception 'Missing original MAIN daily attendance on %; manual HR resolution required',d; end if;
    -- A newer live source can supersede an older effect, but a deleted sole
    -- source cannot be used as evidence for automatic restoration.
    if exists(select 1 from public.suspension_effects fx where fx.employee_id=s.employee_id
      and fx.suspension_date_id=sd.id and fx.work_date=d and fx.reconciled_at is null and fx.source_file_id is not null
      and not exists(select 1 from public.uploaded_files f where f.id::text=fx.source_file_id
        and f.workspace=s.workspace and not f.is_deleted))
      and not exists(select 1 from public.paid_rest_upload_punches p
        join public.uploaded_files f on f.id=p.source_file_id and not f.is_deleted
        where s.workspace='APP' and p.employee_id=s.employee_id and p.work_date=d)
      and not exists(select 1 from public.main_daily_attendance m
        join public.uploaded_files f on f.id=m.source_file_id and not f.is_deleted
        where s.workspace='WAIS' and m.employee_id=s.employee_id and m.work_date=d and not m.is_deleted)
    then raise exception 'Deleted attendance source on %; manual HR resolution required',d; end if;
    perform 1 from public.uploaded_files f where f.workspace=s.workspace and not f.is_deleted
      and f.id::text in (select fx.source_file_id from public.suspension_effects fx
        where fx.suspension_date_id=sd.id and fx.reconciled_at is null)
      order by f.id for share;
  end loop;
  for d in select x from unnest(p_dates) x order by x loop
    select * into sd from public.suspension_dates where suspension_id=p_id and work_date=d for update;
    update public.suspension_dates set state='cancelled',cancelled_by=auth.uid(),cancelled_at=now()
      where id=sd.id;
    update public.main_daily_attendance set suspension_date_id=null,updated_at=now()
      where s.workspace='WAIS' and employee_id=s.employee_id and work_date=d
        and suspension_date_id=sd.id and not is_deleted;
    for fx in select * from public.suspension_effects where suspension_date_id=sd.id
      and reconciled_at is null order by recorded_at desc,id desc loop
      -- Only the latest live uploaded source for each record class is eligible.
      select f.id::text into v_latest_source from public.suspension_effects other
        join public.uploaded_files f on f.id::text=other.source_file_id
          and f.workspace=s.workspace and not f.is_deleted
        where other.suspension_date_id=sd.id and other.reconciled_at is null
          and other.table_name=fx.table_name
          and (fx.table_name<>'half_day_records' or
            other.original_row->>'absent_period'=fx.original_row->>'absent_period')
        order by f.uploaded_at desc,other.recorded_at desc,other.id desc limit 1;
      if fx.source_file_id is distinct from v_latest_source then
        if v_latest_source is null or not exists(
          select 1 from public.suspension_effects other
          join public.uploaded_files newer on newer.id::text=other.source_file_id
            and newer.workspace=s.workspace and not newer.is_deleted
          join public.uploaded_files older on older.id::text=fx.source_file_id
            and older.workspace=s.workspace
          where other.suspension_date_id=sd.id and other.reconciled_at is null
            and other.table_name=fx.table_name and other.source_file_id=v_latest_source
            and newer.uploaded_at>older.uploaded_at
            and (fx.table_name<>'half_day_records' or
              other.original_row->>'absent_period'=fx.original_row->>'absent_period')
            and public.paid_rest_source_live(s.workspace,
              other.original_row||jsonb_build_object('employee_id',s.employee_id))
            and (exists(select 1 from public.main_daily_attendance m
              where s.workspace='WAIS' and m.employee_id=s.employee_id and m.work_date=d
                and not m.is_deleted and m.source_file_id=newer.id)
              or (s.workspace='APP' and exists(select 1 from public.paid_rest_upload_punches p
                where p.employee_id=s.employee_id and p.work_date=d and p.source_file_id=newer.id)
                and not exists(select 1 from public.paid_rest_upload_punches p
                  join public.uploaded_files f on f.id=p.source_file_id
                    and f.workspace='APP' and not f.is_deleted
                  where p.employee_id=s.employee_id and p.work_date=d
                    and f.uploaded_at>newer.uploaded_at))))
        then raise exception 'Attendance effect supersession unproven on %; manual HR resolution required',d; end if;
        continue;
      end if;
      if fx.table_name='absences' and s.workspace='WAIS' and exists(
        select 1 from public.main_daily_attendance m where m.employee_id=s.employee_id
          and m.work_date=d and not m.is_deleted and (m.first_in is not null or m.last_out is not null))
      then raise exception 'MAIN punches conflict with suppressed Absence on %; manual HR resolution required',d; end if;
      if not public.paid_rest_source_live(s.workspace,
        fx.original_row||jsonb_build_object('employee_id',s.employee_id))
      then
        raise exception 'Attendance evidence is no longer current on %; manual HR resolution required',d;
      end if;
      if not exists(select 1 from public.main_daily_attendance m
        where s.workspace='WAIS' and m.employee_id=s.employee_id and m.work_date=d
          and not m.is_deleted and m.source_file_id::text=fx.source_file_id)
        and not (s.workspace='APP' and exists(select 1 from public.paid_rest_upload_punches p
          join public.uploaded_files f on f.id=p.source_file_id
            and f.workspace='APP' and not f.is_deleted
          where p.employee_id=s.employee_id and p.work_date=d and f.id::text=fx.source_file_id
            and not exists(select 1 from public.paid_rest_upload_punches later
              join public.uploaded_files later_file on later_file.id=later.source_file_id
                and later_file.workspace='APP' and not later_file.is_deleted
              where later.employee_id=s.employee_id and later.work_date=d
                and later_file.uploaded_at>f.uploaded_at)))
      then raise exception 'Attendance source supersession unresolved on %; manual HR resolution required',d; end if;
      -- At most one candidate per source and record class can be restored.
      if exists(select 1 from public.suspension_effects other where other.suspension_date_id=sd.id
        and other.id<>fx.id and other.reconciled_at is null and other.table_name=fx.table_name
        and other.source_file_id=fx.source_file_id
        and (fx.table_name<>'half_day_records' or
          other.original_row->>'absent_period'=fx.original_row->>'absent_period'))
      then raise exception 'Ambiguous generated attendance on %; manual HR resolution required',d; end if;
      if fx.effect_kind='existing' then
        execute format('select to_jsonb(t) from public.%I t where t.id::text=$1',fx.table_name)
          into v_current using fx.row_id;
        if v_current is null or
          (v_current-array['is_deleted','deleted_at','deleted_by','deleted_reason','updated_at'])
            is distinct from
          (fx.original_row-array['is_deleted','deleted_at','deleted_by','deleted_reason','updated_at'])
        then raise exception 'Suppressed row changed on %; manual HR resolution required',d; end if;
        execute format('update public.%I set is_deleted=false,deleted_at=null,deleted_by=null,deleted_reason=null where id::text=$1 and is_deleted and deleted_reason=$2 returning id::text',fx.table_name)
          into v_restored using fx.row_id,'covered_by_suspension';
        if v_restored is null then raise exception 'Suppressed row changed on %; manual HR resolution required',d; end if;
      else
        v_snapshot:=fx.original_row;
        if fx.table_name='half_day_records' then
          select * into v_half from pg_catalog.jsonb_populate_record(null::public.half_day_records,v_snapshot);
          -- The half-day natural key also covers deleted rows. Refresh only a
          -- Suspension-owned row; any other occupant is a manual conflict.
          if exists(select 1 from public.half_day_records h where h.employee_id=s.employee_id
            and h.work_date=d and h.absent_period=v_half.absent_period) then
            update public.half_day_records h set employee_name=v_half.employee_name,
              scheduled_start=v_half.scheduled_start,scheduled_end=v_half.scheduled_end,
              reason=v_half.reason,source_type=v_half.source_type,
              source_file_name=v_half.source_file_name,source_file_id=v_half.source_file_id,
              source_time_in=v_half.source_time_in,is_deleted=false,deleted_at=null,
              deleted_by=null,deleted_reason=null
              where h.employee_id=s.employee_id and h.work_date=d and h.absent_period=v_half.absent_period
                and h.is_deleted and h.deleted_reason='covered_by_suspension'
              returning h.id::text into v_restored;
            if v_restored is null then raise exception 'Half-Day conflict on %; manual HR resolution required',d; end if;
            select exists(select 1 from public.half_day_records h where h.id::text=v_restored
              and not h.is_deleted) into v_active_row;
            if not v_active_row then raise exception 'Half-Day reconciliation failed on %',d; end if;
            continue;
          end if;
        end if;
        -- Let the table assign a fresh primary key. Copy only actual stored
        -- columns from the captured row, excluding identity/generated fields.
        select string_agg(format('%I',a.attname),',' order by a.attnum),
          string_agg(format('(s.record).%I',a.attname),',' order by a.attnum)
          into v_columns,v_values from pg_catalog.pg_attribute a
          where a.attrelid=('public.'||fx.table_name)::regclass and a.attnum>0
            and not a.attisdropped and a.attname<>'id' and a.attgenerated='';
        execute format('with s as (select pg_catalog.jsonb_populate_record(null::public.%I,$1) as record) insert into public.%I(%s) select %s from s returning id::text',
          fx.table_name,fx.table_name,v_columns,v_values)
          into v_restored using v_snapshot;
        if v_restored is null then raise exception 'Generated attendance could not be restored on %',d; end if;
      end if;
      execute format('select exists(select 1 from public.%I where id::text=$1 and not is_deleted)',fx.table_name)
        into v_active_row using v_restored;
      if not v_active_row then raise exception 'Generated attendance reconciliation failed on %',d; end if;
    end loop;
    update public.suspension_effects set reconciled_at=now() where suspension_date_id=sd.id and reconciled_at is null;
  end loop;
  update public.suspensions set updated_by=auth.uid(),updated_at=now() where id=p_id;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(s.workspace,auth.uid(),'suspension',p_id::text,'historical_correction',
      jsonb_build_object('hr_scope',s.hr_scope,'dates',p_dates,'reason',btrim(p_reason),
        'impact',v_impact,'attendance_conflicts',v_conflicts));
  return v_impact;
end $$;

create function public.cancel_suspension(p_id uuid,p_reason text) returns void language plpgsql security definer set search_path='' as $$
declare s public.suspensions%rowtype; v_today date; d date;
begin
  perform public.suspension_require_hr();
  v_today:=(now() at time zone 'Asia/Manila')::date;
  if nullif(btrim(p_reason),'') is null then raise exception 'Cancellation reason required'; end if;
  select * into s from public.suspensions where id=p_id and workspace=public.attendance_workspace()
    and hr_scope=public.attendance_hr_scope() and not is_deleted for update;
  if not found then raise exception 'Suspension cancellation denied'; end if;
  if not exists(select 1 from public.suspension_dates where suspension_id=p_id and state='effective' and work_date>v_today)
  then raise exception 'No upcoming dates to cancel'; end if;
  for d in select sd.work_date from public.suspension_dates sd where sd.suspension_id=p_id
    and sd.state='effective' and sd.work_date>v_today order by sd.work_date loop
    if not pg_try_advisory_xact_lock(hashtextextended('suspension:'||s.employee_id::text||':'||d::text,0))
    then raise exception 'Attendance day % is busy; retry cancellation',d; end if;
  end loop;
  if exists(select 1 from public.suspension_dates sd where sd.suspension_id=p_id and sd.state='effective' and sd.work_date>v_today
    and (exists(select 1 from public.suspension_effects fx where fx.suspension_date_id=sd.id
      and fx.reconciled_at is null)
      or exists(select 1 from public.paid_rest_upload_punches p where p.employee_id=s.employee_id and p.work_date=sd.work_date)
      or exists(select 1 from public.main_daily_attendance m where m.employee_id=s.employee_id and m.work_date=sd.work_date and not m.is_deleted)))
  then raise exception 'Future dates with attendance effects require authorized source-backed recovery'; end if;
  update public.suspension_dates set state='cancelled',cancelled_by=auth.uid(),cancelled_at=now()
    where suspension_id=p_id and state='effective' and work_date>v_today;
  update public.main_daily_attendance set suspension_date_id=null,updated_at=now()
    where employee_id=s.employee_id and work_date>v_today
      and suspension_date_id in (select id from public.suspension_dates where suspension_id=p_id and state='cancelled');
  update public.suspensions set cancelled_by=auth.uid(),cancelled_at=now(),cancellation_reason=btrim(p_reason),
    updated_by=auth.uid(),updated_at=now() where id=p_id;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(s.workspace,auth.uid(),'suspension',p_id::text,'cancel',jsonb_build_object('hr_scope',s.hr_scope));
end $$;

-- Soft deletion uses the same source-backed correction engine as served-date
-- recovery. The original effective date set is retained for restoration.
create function public.delete_suspension(p_id uuid,p_reason text,p_confirm_impact boolean,
  p_expected_impact jsonb) returns void language plpgsql security definer set search_path='' as $$
declare s public.suspensions%rowtype; v_dates date[]; v_impact jsonb;
begin
  perform public.suspension_require_hr();
  if nullif(btrim(p_reason),'') is null or length(p_reason)>4000
    or not coalesce(p_confirm_impact,false) or p_expected_impact is null
  then raise exception 'Deletion reason, preview and explicit HR confirmation required'; end if;
  select * into s from public.suspensions where id=p_id and workspace=public.attendance_workspace()
    and hr_scope=public.attendance_hr_scope() and not is_deleted;
  if s.id is null then raise exception 'Suspension deletion denied'; end if;
  select coalesce(array_agg(work_date order by work_date),'{}'::date[]) into v_dates
    from public.suspension_dates where suspension_id=p_id and state='effective';
  if cardinality(v_dates)>0 then
    v_impact:=public.correct_suspension_dates(p_id,v_dates,p_reason,true,p_expected_impact);
  else
    v_impact:='[]'::jsonb;
    if p_expected_impact is distinct from v_impact then raise exception 'Suspension impact changed; review again'; end if;
    perform 1 from public.employees e where e.id=s.employee_id and e.workspace=s.workspace
      and e.hr_scope=s.hr_scope and not e.is_deleted for update;
    if not found then raise exception 'Employee outside authorized scope'; end if;
  end if;
  select * into s from public.suspensions where id=p_id and workspace=public.attendance_workspace()
    and hr_scope=public.attendance_hr_scope() and not is_deleted for update;
  if s.id is null or exists(select 1 from public.suspension_dates
    where suspension_id=p_id and state='effective')
  then raise exception 'Suspension changed during deletion'; end if;
  update public.suspensions set is_deleted=true,deleted_by=auth.uid(),deleted_at=now(),
    deleted_effective_dates=v_dates,updated_by=auth.uid(),updated_at=now() where id=p_id;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(s.workspace,auth.uid(),'suspension',p_id::text,'soft_delete',
      jsonb_build_object('hr_scope',s.hr_scope,'dates',v_dates,'reason',btrim(p_reason),'impact',v_impact));
end $$;

-- Security-definer previews are scoped inside the function; deleted rows are
-- never exposed through the ordinary Suspension SELECT policy.
create function public.suspension_restore_impact(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.suspensions%rowtype; v_dates date[];
begin
  perform public.suspension_require_hr();
  select * into s from public.suspensions where id=p_id and is_deleted
    and workspace=public.attendance_workspace() and hr_scope=public.attendance_hr_scope();
  if s.id is null then raise exception 'Suspension restoration denied'; end if;
  v_dates:=coalesce(s.deleted_effective_dates,'{}'::date[]);
  return jsonb_build_object('dates',to_jsonb(v_dates),'attendance',
    case when cardinality(v_dates)>0 then public.suspension_impact(s.employee_id,v_dates,null)
      else '[]'::jsonb end);
end $$;

create function public.list_deleted_suspensions()
returns table(id uuid,employee_id uuid,workspace text,hr_scope text,reason text,
  deleted_at timestamptz,deleted_by uuid,effective_dates date[])
language plpgsql security definer set search_path='' as $$
begin
  perform public.suspension_require_hr();
  return query select s.id,s.employee_id,s.workspace,s.hr_scope,s.reason,
    s.deleted_at,s.deleted_by,s.deleted_effective_dates
    from public.suspensions s where s.is_deleted
      and s.workspace=public.attendance_workspace() and s.hr_scope=public.attendance_hr_scope()
    order by s.deleted_at desc limit 1000;
end $$;

create function public.restore_suspension(p_id uuid,p_reason text,p_confirm_impact boolean,
  p_expected_impact jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.suspensions%rowtype; d date; v_dates date[]; v_impact jsonb; item jsonb; fx public.suspension_effects%rowtype;
begin
  perform public.suspension_require_hr();
  if nullif(btrim(p_reason),'') is null or length(p_reason)>4000
    or not coalesce(p_confirm_impact,false) or p_expected_impact is null
  then raise exception 'Restoration reason, preview and explicit HR confirmation required'; end if;
  select * into s from public.suspensions where id=p_id and is_deleted
    and workspace=public.attendance_workspace() and hr_scope=public.attendance_hr_scope();
  if s.id is null then raise exception 'Suspension restoration denied'; end if;
  perform 1 from public.employees e where e.id=s.employee_id and e.workspace=s.workspace
    and e.hr_scope=s.hr_scope and not e.is_deleted and e.employment_status='active' for update;
  if not found then raise exception 'Active employee in authorized scope required'; end if;
  select * into s from public.suspensions where id=p_id and is_deleted
    and workspace=public.attendance_workspace() and hr_scope=public.attendance_hr_scope() for update;
  if s.id is null then raise exception 'Suspension restoration denied'; end if;
  v_dates:=coalesce(s.deleted_effective_dates,'{}'::date[]);
  for d in select x from unnest(v_dates) x order by x loop
    if not pg_try_advisory_xact_lock(hashtextextended('suspension:'||s.employee_id::text||':'||d::text,0))
    then raise exception 'Attendance day % is busy; retry restoration',d; end if;
    perform 1 from public.suspension_dates sd where sd.suspension_id=p_id
      and sd.employee_id=s.employee_id and sd.work_date=d and sd.state='cancelled' for update;
    if not found then raise exception 'Suspension date changed on %',d; end if;
  end loop;
  v_impact:=public.suspension_restore_impact(p_id);
  if v_impact is distinct from p_expected_impact then
    raise exception 'Suspension restoration impact changed; review again'; end if;
  for item in select value from jsonb_array_elements(v_impact->'attendance') loop
    d:=(item->>'date')::date;
    if (item->>'suspension')::boolean or (item->>'leave')::boolean or (item->>'service')::boolean
      or (item->>'paid_rest')::boolean or (item->>'exemption')::boolean
      or (item->>'manual_absence')::boolean or (item->>'manual_half_day')::boolean
      or (item->>'manual_undertime')::boolean or (item->>'manual_late')::boolean
    then raise exception 'Authorized or manual conflict on %; resolve before restoration',item->>'date'; end if;
    if s.workspace='WAIS' and exists(select 1 from public.main_daily_attendance m
      where m.employee_id=s.employee_id and m.work_date=d and not m.is_deleted
        and (m.checkout_source='manual' or m.first_in_source='manual'
          or m.manual_checkout_by is not null or m.manual_first_in_by is not null))
    then raise exception 'Manual MAIN attendance on %; resolve before restoration',d; end if;
    if (item->>'source_punches')::integer>0 and not exists(
      select 1 from public.paid_rest_upload_punches p join public.uploaded_files f
        on f.id=p.source_file_id and f.workspace='APP' and not f.is_deleted
        where s.workspace='APP' and p.employee_id=s.employee_id and p.work_date=d)
    then raise exception 'Missing live APP source on %; manual HR resolution required',d; end if;
    if (item->>'main_punches')::integer>0 and not exists(
      select 1 from public.main_daily_attendance m join public.uploaded_files f
        on f.id=m.source_file_id and f.workspace='WAIS' and not f.is_deleted
        where s.workspace='WAIS' and m.employee_id=s.employee_id and m.work_date=d and not m.is_deleted)
    then raise exception 'Missing live MAIN source on %; manual HR resolution required',d; end if;
    perform 1 from public.uploaded_files f where f.workspace=s.workspace and not f.is_deleted
      and (exists(select 1 from public.paid_rest_upload_punches p where s.workspace='APP'
        and p.employee_id=s.employee_id and p.work_date=d and p.source_file_id=f.id)
        or exists(select 1 from public.main_daily_attendance m where s.workspace='WAIS'
          and m.employee_id=s.employee_id and m.work_date=d and m.source_file_id=f.id and not m.is_deleted))
      order by f.id for share;
  end loop;
  update public.suspensions set is_deleted=false,deleted_by=null,deleted_at=null,
    deleted_effective_dates=null,updated_by=auth.uid(),updated_at=now() where id=p_id;
  if cardinality(v_dates)>0 then
    perform public.suspension_apply_dates(p_id,s.employee_id,s.workspace,v_dates);
    for fx in select se.* from public.suspension_effects se
      join public.suspension_dates sd on sd.id=se.suspension_date_id
      where sd.suspension_id=p_id and sd.work_date=any(v_dates) and se.reconciled_at is null loop
      perform 1 from public.uploaded_files f where f.id::text=fx.source_file_id
        and f.workspace=s.workspace and not f.is_deleted for share;
      if not found then raise exception 'Missing live upload on %; manual HR resolution required',fx.work_date; end if;
      if fx.source_file_id is null or not public.paid_rest_source_live(s.workspace,
        fx.original_row||jsonb_build_object('employee_id',s.employee_id))
      then raise exception 'Insufficient attendance provenance on %; manual HR resolution required',fx.work_date; end if;
    end loop;
  end if;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(s.workspace,auth.uid(),'suspension',p_id::text,'restore',
      jsonb_build_object('hr_scope',s.hr_scope,'dates',v_dates,'reason',btrim(p_reason),
        'impact',v_impact,'deleted_at',s.deleted_at,'deleted_by',s.deleted_by));
  return v_impact;
end $$;

-- Future generated exception INSERTs are suppressed only on actual effective
-- dates. Biometric source punches remain in their source tables.
create function public.suspension_generated_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare generated boolean; v_employee uuid; v_matches integer; v_date_id uuid;
begin
  if tg_table_name='absences' then generated:=new.source_type='system_generated';
  elsif tg_table_name='half_day_records' then generated:=new.source_type in ('attendance_upload','system_generated');
  else generated:=true; end if;
  v_employee:=new.employee_id;
  if v_employee is null and tg_table_name in ('absences','late_records','generated_undertimes') then
    select count(distinct e.id),(array_agg(e.id order by e.id))[1] into v_matches,v_employee from public.employees e where e.workspace=new.workspace
      and not e.is_deleted and (public.employee_name_key(e.full_name)=public.employee_name_key(new.employee_name)
        or public.employee_name_key(e.attendance_name)=public.employee_name_key(new.employee_name))
      and e.hr_scope=case when new.workspace='APP' then 'ITC' else 'MAIN' end
    ;
    if v_matches>1 then
      if not new.is_deleted and exists(select 1 from public.suspension_dates sd join public.suspensions s on s.id=sd.suspension_id
        join public.employees e on e.id=sd.employee_id where sd.work_date=new.work_date
          and sd.state='effective' and s.workspace=new.workspace and not s.is_deleted
          and public.employee_name_key(new.employee_name) in
            (public.employee_name_key(e.full_name),public.employee_name_key(e.attendance_name)))
      then raise exception 'Ambiguous suspended attendance identity requires HR review'; end if;
      v_employee:=null;
    end if;
  end if;
  if v_employee is not null then
    if not pg_try_advisory_xact_lock(hashtextextended('suspension:'||v_employee::text||':'||new.work_date::text,0))
    then raise exception 'Attendance day % is busy; retry upload',new.work_date; end if;
  end if;
  if new.is_deleted then return new; end if;
  select sd.id into v_date_id
    from public.suspension_dates sd join public.suspensions s on s.id=sd.suspension_id
    where sd.employee_id=v_employee and sd.work_date=new.work_date and sd.state='effective'
      and s.workspace=new.workspace and not s.is_deleted;
  if v_date_id is not null then
    if generated then
      perform public.suspension_record_effect(v_date_id,tg_table_name,to_jsonb(new),'prevented');
      return null;
    end if;
    raise exception 'Manual attendance conflicts with an effective Suspension date';
  end if;
  return new;
end $$;
-- Run after identity/provenance and Leave precedence triggers, so the ledger
-- contains the final upload identity and no row rejected by those guards.
create trigger zz0_suspension_absence_guard before insert or update on public.absences
  for each row execute function public.suspension_generated_guard();
create trigger zz0_suspension_late_guard before insert or update on public.late_records
  for each row execute function public.suspension_generated_guard();
create trigger zz0_suspension_undertime_guard before insert or update on public.generated_undertimes
  for each row execute function public.suspension_generated_guard();
create trigger zz0_suspension_half_day_guard before insert or update on public.half_day_records
  for each row execute function public.suspension_generated_guard();

create function public.suspension_main_daily_classification() returns trigger language plpgsql security definer set search_path='' as $$
declare v_date_id uuid; v_original jsonb;
begin
  if new.employee_id is null then return new; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('suspension:'||new.employee_id::text||':'||new.work_date::text,0))
  then raise exception 'Attendance day % is busy; retry upload',new.work_date; end if;
  if new.is_deleted then return new; end if;
  select sd.id into v_date_id from public.suspension_dates sd join public.suspensions s on s.id=sd.suspension_id
    where sd.employee_id=new.employee_id and sd.work_date=new.work_date and sd.state='effective'
      and s.workspace='WAIS' and not s.is_deleted;
  if v_date_id is not null then
    if new.suspension_original_metrics is null
      or (tg_op='UPDATE' and new.source_file_id is distinct from old.source_file_id)
      or new.late_minutes<>0 or new.late_seconds<>0
      or new.is_half_day or new.undertime_minutes<>0 then
      new.suspension_original_metrics:=jsonb_build_object('late_minutes',new.late_minutes,
        'late_seconds',new.late_seconds,'is_half_day',new.is_half_day,'undertime_minutes',new.undertime_minutes,
        'source_file_id',new.source_file_id);
    end if;
    new.suspension_date_id:=v_date_id;
    new.late_minutes:=0; new.late_seconds:=0; new.is_half_day:=false; new.undertime_minutes:=0;
    if new.first_in is not null or new.last_out is not null then
      update public.suspension_dates set review_required=true where id=v_date_id;
    end if;
  elsif tg_op='UPDATE' and old.suspension_date_id is not null and new.suspension_date_id is null then
    v_original:=old.suspension_original_metrics;
    if v_original is null or old.source_file_id is null
      or v_original->>'source_file_id' is distinct from old.source_file_id::text
      or not exists(select 1 from public.uploaded_files f where f.id=old.source_file_id
        and f.workspace='WAIS' and not f.is_deleted)
    then raise exception 'Current MAIN attendance provenance unavailable on %; manual HR resolution required',new.work_date; end if;
    if v_original is not null then
      new.late_minutes:=(v_original->>'late_minutes')::integer;
      new.late_seconds:=(v_original->>'late_seconds')::integer;
      new.is_half_day:=(v_original->>'is_half_day')::boolean;
      new.undertime_minutes:=(v_original->>'undertime_minutes')::integer;
    end if;
    new.suspension_original_metrics:=null;
  end if;
  return new;
end $$;
create trigger zz0_suspension_main_daily_classification before insert or update on public.main_daily_attendance
  for each row execute function public.suspension_main_daily_classification();

create function public.suspension_itc_punch_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not pg_try_advisory_xact_lock(hashtextextended('suspension:'||new.employee_id::text||':'||new.work_date::text,0))
  then raise exception 'Attendance day % is busy; retry upload',new.work_date; end if;
  update public.suspension_dates sd set review_required=true from public.suspensions s
    where s.id=sd.suspension_id and s.workspace='APP' and not s.is_deleted
      and sd.employee_id=new.employee_id and sd.work_date=new.work_date and sd.state='effective';
  return new;
end $$;
create trigger aa0_suspension_itc_punch_review after insert on public.paid_rest_upload_punches
  for each row execute function public.suspension_itc_punch_review();

create function public.suspension_authorized_overlap_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare v_employee uuid; v_date date; v_active boolean;
begin
  if tg_table_name='leave_requests' then
    if new.is_deleted or new.status not in ('pending','approved') then return new; end if;
    v_employee:=new.employee_id; v_date:=new.leave_date;
  elsif tg_table_name='paid_rest_records' then
    if new.status<>'active' then return new; end if;
    v_employee:=new.employee_id; v_date:=new.rest_date;
  elsif tg_table_name='exemptions' then
    if new.is_deleted or new.approval_status not in ('pending','approved') then return new; end if;
    v_employee:=new.employee_id; v_date:=new.work_date;
  else return new; end if;
  if v_employee is not null then
    perform 1 from public.employees e where e.id=v_employee for update;
  end if;
  select exists(select 1 from public.suspension_dates sd join public.suspensions s on s.id=sd.suspension_id
    where sd.employee_id=v_employee and sd.work_date=v_date and sd.state='effective' and not s.is_deleted)
    into v_active;
  if v_active then raise exception 'An effective Suspension conflicts with this authorized record'; end if;
  return new;
end $$;
create trigger aa0_suspension_leave_guard before insert or update on public.leave_requests
  for each row execute function public.suspension_authorized_overlap_guard();
create trigger aa0_suspension_paid_rest_guard before insert or update on public.paid_rest_records
  for each row execute function public.suspension_authorized_overlap_guard();
create trigger aa0_suspension_exemption_guard before insert or update on public.exemptions
  for each row execute function public.suspension_authorized_overlap_guard();

create function public.suspension_manual_exception_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare v_employee uuid;
begin
  if new.is_deleted then return new; end if;
  if tg_table_name='manual_undertimes' then v_employee:=new.employee_id; end if;
  if exists(select 1 from public.suspension_dates sd join public.suspensions s on s.id=sd.suspension_id
    where sd.work_date=new.work_date and sd.state='effective' and not s.is_deleted
      and s.workspace=new.workspace and (sd.employee_id=v_employee or (v_employee is null and
        public.suspension_legacy_name_matches(sd.employee_id,new.workspace,new.employee_name))))
  then raise exception 'Manual attendance conflicts with an effective Suspension date'; end if;
  return new;
end $$;
create trigger aa0_suspension_manual_late_guard before insert or update on public.manual_late_records
  for each row execute function public.suspension_manual_exception_guard();
create trigger aa0_suspension_manual_undertime_guard before insert or update on public.manual_undertimes
  for each row execute function public.suspension_manual_exception_guard();

create function public.suspension_service_overlap_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare v_event public.service_events%rowtype; v_employee uuid;
begin
  if tg_table_name='service_event_employees' then
    select * into v_event from public.service_events where id=new.service_event_id;
    v_employee:=new.employee_id;
  else
    v_event:=new;
    if new.status='cancelled' or new.is_deleted then return new; end if;
  end if;
  if v_event.status='cancelled' or v_event.is_deleted then return new; end if;
  if tg_table_name='service_event_employees' then
    perform 1 from public.employees e where e.id=v_employee for update;
    if exists(select 1 from public.suspension_dates sd join public.suspensions s on s.id=sd.suspension_id
      where sd.employee_id=v_employee and sd.state='effective' and not s.is_deleted
        and s.workspace=v_event.workspace and sd.work_date between
          (v_event.service_start at time zone 'Asia/Manila')::date and
          coalesce((v_event.service_end at time zone 'Asia/Manila')::date,sd.work_date))
    then raise exception 'Service assignment overlaps an effective Suspension'; end if;
  else
    perform 1 from public.employees e where e.id in
      (select se.employee_id from public.service_event_employees se where se.service_event_id=new.id)
      order by e.id for update;
    if exists(select 1 from public.service_event_employees se join public.suspension_dates sd on sd.employee_id=se.employee_id
      join public.suspensions s on s.id=sd.suspension_id
      where se.service_event_id=new.id and sd.state='effective' and not s.is_deleted
        and s.workspace=new.workspace and sd.work_date between
          (new.service_start at time zone 'Asia/Manila')::date and
          coalesce((new.service_end at time zone 'Asia/Manila')::date,sd.work_date))
    then raise exception 'Service schedule overlaps an effective Suspension'; end if;
  end if;
  return new;
end $$;
create trigger aa0_suspension_service_membership_guard before insert or update on public.service_event_employees
  for each row execute function public.suspension_service_overlap_guard();
create trigger aa0_suspension_service_schedule_guard before update on public.service_events
  for each row execute function public.suspension_service_overlap_guard();

revoke all on function public.suspension_require_hr(),public.suspension_legacy_name_matches(uuid,text,text),
  public.active_suspension_count(),public.suspension_impact(uuid,date[],uuid),
  public.save_suspension(uuid,uuid,text,date[],text,integer,text,text,text,boolean,uuid),
  public.suspension_correction_impact(uuid,date[]),
  public.correct_suspension_dates(uuid,date[],text,boolean,jsonb),
  public.suspension_record_effect(uuid,text,jsonb,text),public.suspension_apply_dates(uuid,uuid,text,date[]),
  public.delete_suspension(uuid,text,boolean,jsonb),public.suspension_restore_impact(uuid),
  public.list_deleted_suspensions(),public.restore_suspension(uuid,text,boolean,jsonb),
  public.cancel_suspension(uuid,text),public.suspension_generated_guard(),
  public.suspension_authorized_overlap_guard(),public.suspension_service_overlap_guard(),
  public.suspension_main_daily_classification(),public.suspension_itc_punch_review(),
  public.suspension_manual_exception_guard() from public,anon,authenticated;
grant execute on function public.suspension_impact(uuid,date[],uuid),
  public.save_suspension(uuid,uuid,text,date[],text,integer,text,text,text,boolean,uuid),
  public.cancel_suspension(uuid,text),public.active_suspension_count(),
  public.suspension_correction_impact(uuid,date[]),
  public.correct_suspension_dates(uuid,date[],text,boolean,jsonb),
  public.delete_suspension(uuid,text,boolean,jsonb),public.suspension_restore_impact(uuid),
  public.list_deleted_suspensions(),public.restore_suspension(uuid,text,boolean,jsonb) to authenticated;
commit;
