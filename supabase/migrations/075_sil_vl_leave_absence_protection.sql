-- Separate SIL/VL balances and prevent new Leave/Absence overlaps.
-- Forward-only; review and apply manually after migration 074.
begin;

alter table public.leave_requests
  add column if not exists leave_type text not null default 'SIL';
alter table public.leave_requests
  drop constraint if exists leave_requests_leave_type_check;
alter table public.leave_requests
  add constraint leave_requests_leave_type_check check (leave_type in ('SIL', 'VL'));

-- A missing row means "not entitled"; an explicit zero means entitled with no balance.
-- Existing annual adjustments and the five-day entitlement remain SIL.
create table if not exists public.employee_vl_entitlements (
  employee_id uuid not null references public.employees(id),
  workspace text not null check (workspace in ('APP','WAIS')),
  leave_year integer not null check (leave_year between 2000 and 2100),
  entitlement_units integer not null check (entitlement_units between 0 and 2628000),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (employee_id, leave_year)
);
alter table public.employee_vl_entitlements enable row level security;
grant select on public.employee_vl_entitlements to authenticated;
create policy "scoped roles read VL entitlements" on public.employee_vl_entitlements
  for select to authenticated
  using (public.attendance_role() in ('HR','Admin')
    and workspace = public.attendance_workspace()
    and exists (select 1 from public.employees e where e.id=employee_vl_entitlements.employee_id
      and e.hr_scope=public.attendance_hr_scope()
      and e.workspace=employee_vl_entitlements.workspace));

create trigger trg_employee_vl_entitlements_updated_at
  before update on public.employee_vl_entitlements
  for each row execute function public.set_updated_at();

create or replace function public.set_employee_vl_entitlement(
  p_employee_id uuid, p_leave_year integer, p_entitlement_units integer
) returns void language plpgsql security definer set search_path='' as $$
declare e public.employees%rowtype; used_units integer;
begin
  if auth.uid() is null or public.attendance_role() is distinct from 'HR'
    or public.attendance_workspace() not in ('APP','WAIS')
    or public.attendance_hr_scope() is distinct from
      (case public.attendance_workspace() when 'APP' then 'ITC' else 'MAIN' end) then
    raise exception 'Only scoped HR can configure VL';
  end if;
  if p_leave_year is null or p_leave_year not between 2000 and 2100
    or p_entitlement_units is null or p_entitlement_units not between 0 and 2628000 then
    raise exception 'Valid VL year and entitlement required';
  end if;
  select * into e from public.assert_employee_in_hr_scope(p_employee_id);
  if e.workspace is distinct from public.attendance_workspace() then
    raise exception 'Employee is outside your workspace'; end if;
  perform 1 from public.employees where id=e.id for update;
  select coalesce(sum(public.leave_request_effective_units(
    leave_date,start_time,end_time,duration_minutes,normalized_units)),0)
    into used_units from public.leave_requests
    where employee_id=e.id and leave_type='VL' and status in ('pending','approved')
      and not is_deleted and extract(year from leave_date)=p_leave_year;
  if p_entitlement_units < used_units then
    raise exception 'VL entitlement cannot be below approved and pending VL';
  end if;
  insert into public.employee_vl_entitlements
    (employee_id,workspace,leave_year,entitlement_units,created_by)
    values(e.id,e.workspace,p_leave_year,p_entitlement_units,auth.uid())
    on conflict(employee_id,leave_year) do update
      set entitlement_units=excluded.entitlement_units,workspace=excluded.workspace;
  insert into public.audit_logs(workspace,actor_id,actor_email,entity,entity_id,action,payload)
    values(e.workspace,auth.uid(),auth.jwt()->>'email','employee_vl_entitlement',
      e.id::text,'set_vl_entitlement',
      jsonb_build_object('leave_year',p_leave_year,'entitlement_units',p_entitlement_units));
end $$;
revoke all on function public.set_employee_vl_entitlement(uuid,integer,integer) from public,anon;
grant execute on function public.set_employee_vl_entitlement(uuid,integer,integer) to authenticated;

-- The same employee row serializes Leave submission and Absence/Half-Day writes.
create or replace function public.leave_absence_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare covered public.leave_requests%rowtype; period_start time; period_end time;
begin
  if new.is_deleted then return new; end if;
  if tg_op='UPDATE' and not old.is_deleted
    and old.employee_id is not distinct from new.employee_id
    and old.workspace is not distinct from new.workspace
    and old.work_date is not distinct from new.work_date then
    if tg_table_name='absences' then return new; end if;
    if old.scheduled_start is not distinct from new.scheduled_start
      and old.scheduled_end is not distinct from new.scheduled_end then
      return new;
    end if;
  end if;
  if new.employee_id is null then
    raise exception 'An employee identity is required for an Absence classification';
  end if;
  if new.workspace='WAIS' and (
    (tg_table_name='absences' and new.source_type='system_generated')
    or (tg_table_name='half_day_records' and new.source_type in ('attendance_upload','system_generated'))
  ) then
    perform public.lock_undertime_identity('WAIS',new.employee_id,new.work_date);
  end if;
  perform 1 from public.employees e where e.id=new.employee_id
    and e.workspace=new.workspace for update;
  if not found then raise exception 'Absence employee and workspace do not match'; end if;
  if tg_table_name='half_day_records' then
    period_start := new.scheduled_start;
    period_end := new.scheduled_end;
  else
    period_start := time '00:00';
    period_end := time '23:59:59';
  end if;
  select * into covered from public.leave_requests l
    where l.employee_id=new.employee_id and l.workspace=new.workspace
      and l.leave_date=new.work_date and l.status in ('pending','approved')
      and not l.is_deleted and l.start_time < period_end and l.end_time > period_start
    order by l.submitted_at limit 1;
  if covered.id is null then return new; end if;
  if tg_op='INSERT' and tg_table_name='absences'
    and new.source_type='system_generated' then
    -- A generated full-day absence is simply not written over active Leave.
    return null;
  end if;
  -- Generated restorations and Half-Day generators can have earlier writes
  -- or audit steps. An exception rolls those back rather than falsely
  -- claiming an inactive row was restored.
  raise exception 'Cannot create Absence for % on %. A % % Leave already covers this period.',
    coalesce(new.employee_name,'this employee'),new.work_date,covered.status,covered.leave_type;
end $$;
drop trigger if exists aa_leave_absence_guard on public.absences;
create trigger aa_leave_absence_guard before insert or update on public.absences
  for each row execute function public.leave_absence_guard();
drop trigger if exists aa_leave_half_day_guard on public.half_day_records;
create trigger aa_leave_half_day_guard before insert or update on public.half_day_records
  for each row execute function public.leave_absence_guard();
revoke all on function public.leave_absence_guard() from public,anon,authenticated;

-- A typed entry point keeps legacy callers SIL-only and retains the same
-- schedule-aware duration and pending-reservation arithmetic.
create or replace function public.submit_typed_leave_request(
  p_employee_id uuid,p_leave_date date,p_start_time time,p_end_time time,
  p_duration_minutes integer,p_leave_type text,p_informed text[] default '{}',p_reason text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare e public.employees%rowtype; new_id uuid; request_units integer;
  approved_units integer; pending_units integer; capacity_units integer;
begin
  if auth.uid() is null or public.attendance_role() is distinct from 'HR' then
    raise exception 'Only HR can submit leave requests'; end if;
  if p_leave_type is null or p_leave_type not in ('SIL','VL') then
    raise exception 'Choose SIL or VL Leave'; end if;
  if p_leave_date is null or p_start_time is null or p_end_time is null
    or p_duration_minutes is null or p_end_time<=p_start_time
    or p_duration_minutes<=0 or nullif(btrim(p_reason),'') is null then
    raise exception 'Valid leave details required'; end if;
  if coalesce(array_length(p_informed,1),0)=0 then
    raise exception 'Informed person required'; end if;
  request_units := public.leave_request_canonical_units(p_leave_date,p_start_time,p_end_time);
  if request_units<=0 or request_units <> p_duration_minutes *
    (case when extract(dow from p_leave_date)=6 then 16 else 15 end) then
    raise exception 'Leave duration does not match the configured work schedule'; end if;
  select * into e from public.assert_employee_in_hr_scope(p_employee_id);
  if e.workspace is distinct from public.attendance_workspace() then
    raise exception 'Employee is outside your workspace'; end if;
  perform 1 from public.employees where id=e.id for update;
  if exists(select 1 from public.absences a where a.employee_id=e.id
    and a.workspace=e.workspace and a.work_date=p_leave_date and not a.is_deleted)
    or exists(select 1 from public.half_day_records h where h.employee_id=e.id
      and h.workspace=e.workspace and h.work_date=p_leave_date and not h.is_deleted
      and h.scheduled_start<p_end_time and h.scheduled_end>p_start_time) then
    raise exception 'Existing Absence conflicts with this Leave; HR review required'; end if;
  select coalesce(sum(public.leave_request_effective_units(
    leave_date,start_time,end_time,duration_minutes,normalized_units)),0)
    into approved_units from public.leave_requests
    where employee_id=e.id and leave_type=p_leave_type and status='approved'
      and not is_deleted and extract(year from leave_date)=extract(year from p_leave_date);
  select coalesce(sum(public.leave_request_effective_units(
    leave_date,start_time,end_time,duration_minutes,normalized_units)),0)
    into pending_units from public.leave_requests
    where employee_id=e.id and leave_type=p_leave_type and status='pending'
      and not is_deleted and extract(year from leave_date)=extract(year from p_leave_date);
  if p_leave_type='SIL' then
    select 36000 + coalesce(adjustment_minutes,0)*15 into capacity_units
      from public.employee_leave_adjustments
      where employee_id=e.id and leave_year=extract(year from p_leave_date)::integer;
    capacity_units := coalesce(capacity_units,36000);
  else
    select entitlement_units into capacity_units from public.employee_vl_entitlements
      where employee_id=e.id and workspace=e.workspace
        and leave_year=extract(year from p_leave_date)::integer;
    if capacity_units is null then raise exception 'This employee has no VL entitlement.'; end if;
  end if;
  if request_units>capacity_units-approved_units-pending_units then
    raise exception 'Requested leave exceeds the available % balance',p_leave_type; end if;
  if exists(select 1 from public.leave_requests where employee_id=e.id
    and leave_date=p_leave_date and not is_deleted and status in ('pending','approved')) then
    raise exception 'An active leave request already exists for this employee on this date.'; end if;
  insert into public.leave_requests(workspace,employee_id,employee_name,leave_date,
    start_time,end_time,duration_minutes,normalized_units,leave_type,
    informed_parties,reason,status,submitted_by)
    values(e.workspace,e.id,e.full_name,p_leave_date,p_start_time,p_end_time,
      p_duration_minutes,request_units,p_leave_type,coalesce(p_informed,'{}'),
      btrim(p_reason),'pending',auth.uid()) returning id into new_id;
  return new_id;
end $$;
revoke all on function public.submit_typed_leave_request(uuid,date,time,time,integer,text,text[],text)
  from public,anon;
grant execute on function public.submit_typed_leave_request(uuid,date,time,time,integer,text,text[],text)
  to authenticated;

create or replace function public.submit_leave_request(
  p_employee_id uuid,p_leave_date date,p_start_time time,p_end_time time,
  p_duration_minutes integer,p_informed text[] default '{}',p_reason text default null
) returns uuid language plpgsql security definer set search_path='' as $$
begin
  return public.submit_typed_leave_request(p_employee_id,p_leave_date,p_start_time,
    p_end_time,p_duration_minutes,'SIL',p_informed,p_reason);
end $$;

create or replace function public.review_typed_leave_request(
  p_id uuid,p_status text,p_classification text,p_remarks text,p_main boolean
) returns void language plpgsql security definer set search_path='' as $$
declare x public.leave_requests%rowtype; employee_key uuid; used_units integer; capacity_units integer;
  request_units integer;
begin
  if auth.uid() is null or public.attendance_role() is distinct from 'Admin'
    or public.attendance_workspace() not in ('APP','WAIS') then
    raise exception 'Only scoped Admin can review leave requests'; end if;
  if p_status is null or p_status not in ('approved','rejected') then
    raise exception 'Invalid review status'; end if;
  if p_main and (public.attendance_workspace() is distinct from 'WAIS'
    or public.attendance_hr_scope() is distinct from 'MAIN') then
    raise exception 'MAIN Admin scope required'; end if;
  if not p_main and public.attendance_workspace() is distinct from 'APP' then
    raise exception 'APP Admin scope required'; end if;
  if p_main and (p_classification is null
    or p_classification not in ('excused','unexcused')) then
    raise exception 'Attendance Classification is required'; end if;
  select employee_id into employee_key from public.leave_requests where id=p_id
    and workspace=public.attendance_workspace() and not is_deleted;
  if employee_key is null then raise exception 'Pending leave request in your HR scope required'; end if;
  perform 1 from public.employees where id=employee_key for update;
  select * into x from public.leave_requests where id=p_id
    and workspace=public.attendance_workspace() and not is_deleted for update;
  if x.id is null or x.status<>'pending' then
    raise exception 'Pending leave request in your HR scope required'; end if;
  if not exists(select 1 from public.employees e where e.id=x.employee_id
    and e.workspace=x.workspace and e.hr_scope=public.attendance_hr_scope()) then
    raise exception 'Employee is outside your HR scope'; end if;
  if x.submitted_by=auth.uid() then raise exception 'Self-approval is not allowed'; end if;
  request_units := public.leave_request_effective_units(
    x.leave_date,x.start_time,x.end_time,x.duration_minutes,x.normalized_units);
  if p_status='approved' then
    if exists(select 1 from public.absences a where a.employee_id=x.employee_id
      and a.workspace=x.workspace and a.work_date=x.leave_date and not a.is_deleted)
      or exists(select 1 from public.half_day_records h where h.employee_id=x.employee_id
        and h.workspace=x.workspace and h.work_date=x.leave_date and not h.is_deleted
        and h.scheduled_start<x.end_time and h.scheduled_end>x.start_time) then
      raise exception 'Existing Absence conflicts with this Leave; HR review required';
    end if;
    select coalesce(sum(public.leave_request_effective_units(
      leave_date,start_time,end_time,duration_minutes,normalized_units)),0)
      into used_units from public.leave_requests
      where employee_id=x.employee_id and leave_type=x.leave_type
        and status='approved' and not is_deleted
        and extract(year from leave_date)=extract(year from x.leave_date);
    if x.leave_type='SIL' then
      select 36000+coalesce(adjustment_minutes,0)*15 into capacity_units
        from public.employee_leave_adjustments where employee_id=x.employee_id
          and leave_year=extract(year from x.leave_date)::integer;
      capacity_units := coalesce(capacity_units,36000);
    else
      select entitlement_units into capacity_units from public.employee_vl_entitlements
        where employee_id=x.employee_id and workspace=x.workspace
          and leave_year=extract(year from x.leave_date)::integer;
      if capacity_units is null then
        raise exception 'This employee has no VL entitlement.'; end if;
    end if;
    if used_units+request_units>capacity_units then
      raise exception 'Insufficient % leave balance',x.leave_type; end if;
  end if;
  update public.leave_requests set normalized_units=request_units,
    attendance_classification=case when p_main then p_classification else attendance_classification end,
    status=p_status,reviewed_by=auth.uid(),reviewed_at=now(),
    review_remarks=nullif(btrim(p_remarks),'') where id=x.id;
end $$;
revoke all on function public.review_typed_leave_request(uuid,text,text,text,boolean)
  from public,anon,authenticated;

create or replace function public.review_leave_request(
  p_id uuid,p_status text,p_remarks text default null
) returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.review_typed_leave_request(p_id,p_status,null,p_remarks,false);
end $$;
create or replace function public.review_leave_request_main(
  p_id uuid,p_classification text,p_status text,p_remarks text default null
) returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.review_typed_leave_request(p_id,p_status,p_classification,p_remarks,true);
end $$;

-- Legacy manual adjustments continue to edit SIL only.
create or replace function public.set_employee_remaining_leave(
  p_employee_id uuid,p_leave_year integer,p_remaining_minutes integer,
  p_remarks text default null
) returns void language plpgsql security definer set search_path='' as $$
declare e public.employees%rowtype; approved_units integer; old_adjustment integer;
  previous_remaining integer; new_adjustment integer;
begin
  if auth.uid() is null or public.attendance_role() is distinct from 'HR' then
    raise exception 'Only HR can edit remaining leave'; end if;
  if p_leave_year is null or p_leave_year not between 2000 and 2100
    or p_remaining_minutes is null or p_remaining_minutes<0
    or p_remaining_minutes>2400 then
    raise exception 'Valid leave year and remaining balance required'; end if;
  select * into e from public.assert_employee_in_hr_scope(p_employee_id);
  if e.workspace is distinct from public.attendance_workspace() then
    raise exception 'Employee is outside your workspace'; end if;
  perform 1 from public.employees where id=e.id for update;
  select coalesce(sum(public.leave_request_effective_units(
    leave_date,start_time,end_time,duration_minutes,normalized_units)),0)
    into approved_units from public.leave_requests where employee_id=e.id
      and leave_type='SIL' and status='approved' and not is_deleted
      and extract(year from leave_date)=p_leave_year;
  select coalesce(adjustment_minutes,0) into old_adjustment
    from public.employee_leave_adjustments
    where employee_id=e.id and leave_year=p_leave_year for update;
  previous_remaining := greatest(0,round(
    (36000+coalesce(old_adjustment,0)*15-approved_units)::numeric/15));
  new_adjustment := p_remaining_minutes+round(approved_units::numeric/15)-2400;
  insert into public.employee_leave_adjustments
    (employee_id,workspace,leave_year,adjustment_minutes,remarks,created_by)
    values(e.id,e.workspace,p_leave_year,new_adjustment,
      nullif(btrim(p_remarks),''),auth.uid())
    on conflict(employee_id,leave_year) do update
      set workspace=excluded.workspace,adjustment_minutes=excluded.adjustment_minutes,
        remarks=excluded.remarks;
  insert into public.audit_logs(workspace,actor_id,actor_email,entity,entity_id,action,payload)
    values(e.workspace,auth.uid(),auth.jwt()->>'email','employee_leave_adjustment',
      e.id::text,'set_remaining_leave',jsonb_build_object(
        'leave_year',p_leave_year,'previous_remaining_minutes',previous_remaining,
        'new_remaining_minutes',p_remaining_minutes,'adjustment_minutes',new_adjustment));
end $$;

-- Keep WAIS Service cancellation possible when an original generated Absence
-- or Half-Day would conflict with a newer active Leave. All other Service
-- reconciliation behavior is preserved from migration 059.
create or replace function public.reconcile_main_service_day(p_employee uuid,p_date date,p_exclude uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare
  r record; target record; a public.main_daily_attendance%rowtype;
  coverage tstzmultirange; office tstzmultirange; missing tstzmultirange;
  owner_id uuid; row_key jsonb; tracked boolean; manual_exists boolean; source_active boolean;
  covered boolean; should_restore boolean; old_guard text; old_service_guard text;
  base_out time; base_at timestamptz; checkout_at timestamptz; checkout_event uuid; shift_end time;
  legacy record; legacy_id text; baseline_minutes integer; remaining_minutes integer; partial_coverage boolean;
begin
  if p_employee is null or p_date is null or not exists(select 1 from public.employees e
    where e.id=p_employee and e.workspace='WAIS' and e.hr_scope='MAIN') then return; end if;
  perform public.lock_undertime_identity('WAIS',p_employee,p_date);
  -- Serialize with Leave submission so the overlap decision cannot race a new Leave.
  perform 1 from public.employees e where e.id=p_employee and e.workspace='WAIS'
    and e.hr_scope='MAIN' for update;
  old_guard:=current_setting('watts.main_service_reconcile',true);
  old_service_guard:=current_setting('watts.service_reconcile',true);
  perform set_config('watts.main_service_reconcile','1',true);
  perform set_config('watts.service_reconcile','1',true);
  coverage:=public.main_service_coverage(p_employee,p_date,p_exclude);
  office:=public.main_service_office_coverage(p_employee,p_date);
  select * into a from public.main_daily_attendance d where d.workspace='WAIS'
    and d.employee_id=p_employee and d.work_date=p_date and not d.is_deleted for update;

  -- 042/043 sometimes returned NULL from BEFORE INSERT: no attendance row was
  -- saved. Only a legacy suppression ledger is authority to recover that row.
  -- Never infer a missing row from Service membership alone.
  for legacy in select f.* from public.service_event_effects f
    join public.service_events e on e.id=f.service_event_id and e.workspace='WAIS'
    where f.employee_id=p_employee and f.work_date=p_date and f.applied
      and f.generated_records='[]'::jsonb and (f.suppressed_absence or f.suppressed_undertime)
  loop
    if legacy.suppressed_absence then
      select x.id::text into legacy_id from public.absences x where x.workspace='WAIS' and x.employee_id=p_employee
        and x.work_date=p_date and x.source_type='system_generated' and x.is_deleted
        and x.deleted_reason='Service covered the work date' and not coalesce(x.removed_from_recycle_bin,false)
        order by x.deleted_at desc nulls last limit 1;
      if legacy_id is null and p_date<=(now() at time zone 'Asia/Manila')::date
        and (a.id is null or (a.first_in is null and a.last_out is null))
        and not exists(select 1 from public.absences x where x.workspace='WAIS' and x.employee_id=p_employee and x.work_date=p_date)
        and not exists(select 1 from public.main_daily_attendance d where d.workspace='WAIS' and d.employee_id=p_employee and d.work_date=p_date and d.is_deleted) then
        insert into public.absences(workspace,employee_id,employee_name,work_date,reason,informed_to,source_type,source_attendance_date,is_deleted,deleted_at,deleted_reason)
          select 'WAIS',e.id,e.full_name,p_date,'No biometric attendance record','{}','system_generated',p_date,true,now(),'WAIS Service attendance coverage'
          from public.employees e where e.id=p_employee and e.workspace='WAIS' and e.hr_scope='MAIN'
            and not e.is_deleted and e.employment_status='active' and (e.start_date is null or e.start_date<=p_date)
          returning id::text into legacy_id;
      end if;
      if legacy_id is not null then
        update public.absences set deleted_reason='WAIS Service attendance coverage' where id::text=legacy_id;
        update public.service_event_effects set generated_records=generated_records||jsonb_build_array(jsonb_build_object('type','absence','id',legacy_id))
          where service_event_id=legacy.service_event_id and employee_id=p_employee and work_date=p_date;
      end if;
    end if;
    if legacy.suppressed_undertime then
      select x.id::text into legacy_id from public.generated_undertimes x where x.workspace='WAIS' and x.employee_id=p_employee
        and x.work_date=p_date and x.is_deleted and x.deleted_reason='Completed service supplied final checkout'
        and not coalesce(x.removed_from_recycle_bin,false) order by x.deleted_at desc nulls last limit 1;
      base_out:=coalesce(a.biometric_last_out,(a.biometric_last_out_at at time zone 'Asia/Manila')::time);
      shift_end:=case when extract(dow from p_date)=6 then time '15:15' else time '17:00' end;
      if legacy_id is null and a.id is not null and base_out<shift_end and (a.first_in is null or base_out>=a.first_in)
        and not exists(select 1 from public.generated_undertimes x where x.workspace='WAIS' and x.employee_id=p_employee and x.work_date=p_date)
        and not exists(select 1 from public.manual_undertimes x where x.workspace='WAIS' and x.employee_id=p_employee and x.work_date=p_date and not x.is_deleted) then
        insert into public.generated_undertimes(workspace,employee_id,employee_name,work_date,time_in,minutes_undertime,source_file_id,source_file_name,is_deleted,deleted_at,deleted_reason)
          values('WAIS',p_employee,a.employee_name,p_date,base_out::text,greatest(0,(extract(epoch from (shift_end-base_out))/60)::integer),a.source_file_id::text,a.source_file_name,true,now(),'WAIS Service attendance coverage')
          returning id::text into legacy_id;
      end if;
      if legacy_id is not null then
        update public.generated_undertimes set deleted_reason='WAIS Service attendance coverage' where id::text=legacy_id;
        update public.service_event_effects set generated_records=generated_records||jsonb_build_array(jsonb_build_object('type','undertime','id',legacy_id))
          where service_event_id=legacy.service_event_id and employee_id=p_employee and work_date=p_date;
      end if;
    end if;
  end loop;

  -- Retain ledger history even when coverage moves to another Service.
  update public.service_event_effects f set applied=false,rolled_back_at=now(),
    checkout_applied=false,suppressed_absence=false,suppressed_half_day=false,suppressed_undertime=false
    where f.employee_id=p_employee and f.work_date=p_date and f.applied
      and exists(select 1 from public.service_events e where e.id=f.service_event_id and e.workspace='WAIS');

  for r in
    select 'absence'::text kind,'absences'::text tab,x.id::text id,to_jsonb(x) data from public.absences x
      where x.workspace='WAIS' and x.employee_id=p_employee and x.work_date=p_date and x.source_type='system_generated'
    union all
    select 'half_day','half_day_records',x.id::text,to_jsonb(x) from public.half_day_records x
      where x.workspace='WAIS' and x.employee_id=p_employee and x.work_date=p_date and x.source_type in ('attendance_upload','system_generated')
    union all
    select 'undertime','generated_undertimes',x.id::text,to_jsonb(x) from public.generated_undertimes x
      where x.workspace='WAIS' and x.employee_id=p_employee and x.work_date=p_date
  loop
    row_key:=jsonb_build_object('type',r.kind,'id',r.id);
    tracked:=exists(select 1 from public.service_event_effects f where f.employee_id=p_employee and f.work_date=p_date
      and f.generated_records @> jsonb_build_array(row_key));
    if (r.data->>'is_deleted')::boolean and
       (not tracked or r.data->>'deleted_reason' is distinct from 'WAIS Service attendance coverage'
        or coalesce((r.data->>'removed_from_recycle_bin')::boolean,false)) then continue; end if;
    select * into target from public.main_service_attendance_target(r.kind,r.id);
    if target.employee_id is null then continue; end if;
    missing:=target.required_period-office;
    manual_exists:=case r.kind
      when 'absence' then exists(select 1 from public.absences m where m.workspace='WAIS' and m.employee_id=p_employee and m.work_date=p_date and m.source_type='manual' and not m.is_deleted)
      when 'half_day' then exists(select 1 from public.half_day_records m where m.workspace='WAIS' and m.employee_id=p_employee and m.work_date=p_date and m.absent_period=r.data->>'absent_period' and m.source_type='manual' and not m.is_deleted)
      else exists(select 1 from public.manual_undertimes m where m.workspace='WAIS' and m.employee_id=p_employee and m.work_date=p_date and not m.is_deleted) end;
    source_active:=not exists(select 1 from public.main_daily_attendance d where d.workspace='WAIS'
      and d.employee_id=p_employee and d.work_date=p_date and d.is_deleted)
      and (nullif(r.data->>'source_file_id','') is null or exists(select 1 from public.uploaded_files u
        where u.id::text=r.data->>'source_file_id' and u.workspace='WAIS' and not u.is_deleted));
    covered:=not manual_exists and source_active and missing<>'{}'::tstzmultirange and missing<@coverage;
    partial_coverage:=r.kind='undertime' and not manual_exists and source_active
      and missing && coverage and not covered;
    if r.kind='undertime' and not manual_exists and source_active and (tracked or missing && coverage) then
      select (j->>'original_minutes')::integer into baseline_minutes from public.service_event_effects f
        cross join lateral jsonb_array_elements(f.generated_records) j
        where f.employee_id=p_employee and f.work_date=p_date and j @> row_key
          and j ? 'original_minutes' limit 1;
      baseline_minutes:=coalesce(baseline_minutes,(r.data->>'minutes_undertime')::integer);
      base_out:=case when a.checkout_source='manual' then a.last_out else coalesce(a.biometric_last_out,
        (a.biometric_last_out_at at time zone 'Asia/Manila')::time,case when a.checkout_source='biometric' then a.last_out end) end;
      if base_out is not null then
        baseline_minutes:=greatest(0,(extract(epoch from ((case when extract(dow from p_date)=6 then time '15:15' else time '17:00' end)-base_out))/60)::integer);
      end if;
      row_key:=row_key||jsonb_build_object('original_minutes',baseline_minutes);
      if missing && coverage then
        select coalesce(sum(extract(epoch from (upper(v)-lower(v)))/60),0)::integer into remaining_minutes from unnest(missing-coverage) v;
      else remaining_minutes:=baseline_minutes;
      end if;
      update public.generated_undertimes set minutes_undertime=remaining_minutes where id::text=r.id;
    end if;
    if covered or partial_coverage then
      select e.id into owner_id from public.service_events e
      join public.service_event_employees l on l.service_event_id=e.id and l.workspace='WAIS' and l.employee_id=p_employee
      where e.workspace='WAIS' and not e.is_deleted and e.status in ('in_service','completed')
        and e.id is distinct from p_exclude and e.service_start<least(coalesce(e.service_end,now()),now())
        and tstzmultirange(tstzrange(e.service_start,least(coalesce(e.service_end,now()),now()),'[)')) && missing
      order by e.service_start,e.id limit 1;
      if owner_id is null then continue; end if;
      -- Dynamic table names come exclusively from the three literals above.
      if covered and not (r.data->>'is_deleted')::boolean then
        execute format('update public.%I set is_deleted=true,deleted_at=now(),deleted_by=auth.uid(),deleted_reason=$1 where id::text=$2',r.tab)
          using 'WAIS Service attendance coverage',r.id;
        insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
          values('WAIS',auth.uid(),r.tab,r.id,'service_suppress',jsonb_build_object('service_event_id',owner_id,'work_date',p_date));
      end if;
      insert into public.service_event_effects(service_event_id,employee_id,work_date,attendance_id,generated_records,
        suppressed_absence,suppressed_half_day,suppressed_undertime,applied,rolled_back_at)
      values(owner_id,p_employee,p_date,a.id,jsonb_build_array(row_key),r.kind='absence',r.kind='half_day',r.kind='undertime' and covered,true,null)
      on conflict(service_event_id,employee_id,work_date) do update set
        attendance_id=excluded.attendance_id,applied=true,rolled_back_at=null,
        suppressed_absence=public.service_event_effects.suppressed_absence or excluded.suppressed_absence,
        suppressed_half_day=public.service_event_effects.suppressed_half_day or excluded.suppressed_half_day,
        suppressed_undertime=public.service_event_effects.suppressed_undertime or excluded.suppressed_undertime,
        generated_records=case when public.service_event_effects.generated_records @> excluded.generated_records
          then public.service_event_effects.generated_records else public.service_event_effects.generated_records||excluded.generated_records end;
    end if;
    if not covered and tracked and (r.data->>'is_deleted')::boolean then
      should_restore:=not manual_exists and source_active and missing<>'{}'::tstzmultirange;
      if r.kind='absence' and a.id is not null and (a.first_in is not null or a.last_out is not null) then should_restore:=false; end if;
      -- Never resurrect an obsolete duplicate, a manually deleted row, or a row
      -- whose upload was deleted. Restores update the original identity only.
      if should_restore then
        if r.kind='half_day' then
          should_restore:=not exists(select 1 from public.half_day_records h where h.workspace='WAIS' and h.employee_id=p_employee and h.work_date=p_date and h.absent_period=r.data->>'absent_period' and not h.is_deleted);
        else
          execute format('select not exists(select 1 from public.%I where workspace=''WAIS'' and employee_id=$1 and work_date=$2 and not is_deleted)',r.tab)
            into should_restore using p_employee,p_date;
        end if;
      end if;
      if should_restore and r.kind in ('absence','half_day') then
        -- The original generated row remains soft-suppressed when active Leave
        -- covers its period. Do not issue a false service_restore audit event.
        should_restore:=not exists(
          select 1 from public.leave_requests l
          where l.employee_id=p_employee and l.workspace='WAIS'
            and l.leave_date=p_date and l.status in ('pending','approved')
            and not l.is_deleted
            and l.start_time < case when r.kind='half_day'
              then (r.data->>'scheduled_end')::time else time '23:59:59' end
            and l.end_time > case when r.kind='half_day'
              then (r.data->>'scheduled_start')::time else time '00:00' end
        );
      end if;
      if should_restore then
        execute format('update public.%I set is_deleted=false,deleted_at=null,deleted_by=null,deleted_reason=null where id::text=$1',r.tab) using r.id;
        insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
          values('WAIS',auth.uid(),r.tab,r.id,'service_restore',jsonb_build_object('work_date',p_date));
      end if;
    end if;
  end loop;

  -- Effective checkout uses an actual completed Service end, never now() or a
  -- fabricated end for an open Service. Manual checkout and raw punches win.
  if a.id is not null and a.checkout_source is distinct from 'manual' then
    base_out:=coalesce(a.biometric_last_out,(a.biometric_last_out_at at time zone 'Asia/Manila')::time,
      case when a.checkout_source='biometric' then a.last_out end);
    base_at:=(p_date+base_out) at time zone 'Asia/Manila';
    shift_end:=case when extract(dow from p_date)=6 then time '15:15' else time '17:00' end;
    select e.service_end,e.id into checkout_at,checkout_event from public.service_events e
      join public.service_event_employees l on l.service_event_id=e.id and l.workspace='WAIS' and l.employee_id=p_employee
      where e.workspace='WAIS' and not e.is_deleted and e.status='completed' and e.id is distinct from p_exclude
        and e.service_end<=now() and e.service_end>coalesce(base_at,(p_date+a.first_in) at time zone 'Asia/Manila')
        and e.service_start<((p_date+shift_end) at time zone 'Asia/Manila')
        and e.service_end>(p_date::timestamp at time zone 'Asia/Manila')
        and (public.main_service_work_period(p_date) * tstzmultirange(tstzrange(
          coalesce(base_at,(p_date+a.first_in) at time zone 'Asia/Manila'),e.service_end,'[)'))) <@ coverage
        and (base_out is null or a.first_in is null or base_out>=a.first_in)
      order by e.service_end desc,e.id limit 1;
    if checkout_event is not null then
      update public.main_daily_attendance set effective_last_out_at=checkout_at,
        last_out=(checkout_at at time zone 'Asia/Manila')::time,checkout_source='service',service_event_id=checkout_event,
        status='complete',undertime_minutes=case when checkout_at>=(p_date+shift_end) at time zone 'Asia/Manila' then 0
          else greatest(0,(extract(epoch from ((p_date+shift_end) at time zone 'Asia/Manila'-checkout_at))/60)::integer) end,
        updated_at=now() where id=a.id;
      insert into public.service_event_effects(service_event_id,employee_id,work_date,attendance_id,checkout_applied,applied)
        values(checkout_event,p_employee,p_date,a.id,true,true)
        on conflict(service_event_id,employee_id,work_date) do update set checkout_applied=true,applied=true,rolled_back_at=null;
    elsif a.checkout_source='service' then
      update public.main_daily_attendance set effective_last_out_at=base_at,last_out=base_out,
        checkout_source=case when base_out is null then null else 'biometric' end,service_event_id=null,
        status=case when base_out is null or base_out<a.first_in then 'missing_checkout' else 'complete' end,
        undertime_minutes=case when base_out is null or base_out<a.first_in then 0 else greatest(0,(extract(epoch from (shift_end-base_out))/60)::integer) end,
        updated_at=now() where id=a.id;
    end if;
  end if;
  perform set_config('watts.main_service_reconcile',coalesce(old_guard,''),true);
  perform set_config('watts.service_reconcile',coalesce(old_service_guard,''),true);
end $$;

commit;
