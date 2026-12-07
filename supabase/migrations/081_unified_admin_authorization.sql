-- Forward-only Unified Admin candidate for MANUAL review and application only.
-- No account or membership is created by this migration.
begin;

-- The transaction keeps these RPCs unavailable until their target-row guards
-- have been replaced. Existing wrapper signatures stay unchanged.
revoke all on function public.review_exemption(bigint,text,text) from public,anon,authenticated;
revoke all on function public.update_itc_service_authorization(uuid,text,text,text) from public,anon,authenticated;
-- The legacy generic reviewer has no current frontend caller and can review
-- specialized requests without their target-record checks. Keep its body for
-- recovery, but remove API execution until those workflows are reviewed.
revoke all on function public.review_manual_hr_request(text,text,text,text)
  from public,anon,authenticated;

create table public.admin_workspace_memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace text not null,
  hr_scope text not null,
  granted_at timestamptz not null default now(),
  granted_by uuid references auth.users(id),
  primary key(user_id,workspace,hr_scope),
  constraint admin_membership_pair check (
    (workspace='APP' and hr_scope='ITC') or (workspace='WAIS' and hr_scope='MAIN'))
);
alter table public.admin_workspace_memberships enable row level security;
revoke all on public.admin_workspace_memberships from public,anon,authenticated;
grant select on public.admin_workspace_memberships to authenticated;
create policy admin_memberships_self_read on public.admin_workspace_memberships
  for select to authenticated using (user_id=auth.uid()
    and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='Admin'));

-- The profile pair preserves both existing Admin accounts; additional offices
-- require an explicit membership. HR gains no membership-based authority.
create function public.admin_can_access_office(p_workspace text,p_scope text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(auth.uid() is not null
    and ((p_workspace='APP' and p_scope='ITC')
      or (p_workspace='WAIS' and p_scope='MAIN'))
    and exists(select 1 from public.profiles p where p.id=auth.uid()
      and p.role='Admin'
      and ((p.workspace=p_workspace)
        or exists(select 1 from public.admin_workspace_memberships m
          where m.user_id=p.id and m.workspace=p_workspace and m.hr_scope=p_scope))),false)
$$;
revoke all on function public.admin_can_access_office(text,text) from public,anon;
grant execute on function public.admin_can_access_office(text,text) to authenticated;

-- Additive Admin read policies; existing HR and single-office Admin policies
-- stay intact. Every predicate is bound to the row's actual workspace.
create policy unified_admin_employees_read on public.employees for select to authenticated
  using (public.admin_can_access_office(workspace,hr_scope));
create policy unified_admin_lates_read on public.late_records for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_manual_lates_read on public.manual_late_records for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_generated_undertimes_read on public.generated_undertimes for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_manual_undertimes_read on public.manual_undertimes for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_memo_reads_read on public.memo_reads for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_exemptions_read on public.exemptions for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_exemption_pictures_read on public.exemption_pictures for select to authenticated
  using (exists(select 1 from public.exemptions e where e.id=exemption_id
    and e.workspace=exemption_pictures.workspace and not e.is_deleted
    and public.admin_can_access_office(e.workspace,
      case e.workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end)));
create policy unified_admin_exemption_storage_read on storage.objects for select to authenticated
  using (bucket_id='attendance-files' and (storage.foldername(name))[1]='exemptions'
    and public.admin_can_access_office((storage.foldername(name))[2],
      case (storage.foldername(name))[2] when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_employee_photo_read on storage.objects for select to authenticated
  using (bucket_id='employee-profile-pictures' and (storage.foldername(name))[1]='employees'
    and exists(select 1 from public.employees e where e.id::text=(storage.foldername(name))[2]
      and public.admin_can_access_office(e.workspace,e.hr_scope)));
create policy unified_admin_leave_read on public.leave_requests for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_absences_read on public.absences for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_uploaded_files_read on public.uploaded_files for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_service_read on public.service_events for select to authenticated
  using (not is_deleted and public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_service_people_read on public.service_event_employees for select to authenticated
  using (exists (select 1 from public.service_events s where s.id=service_event_id
    and not s.is_deleted and public.admin_can_access_office(s.workspace,
      case s.workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end)));
create policy unified_admin_paid_rest_read on public.paid_rest_records for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_paid_rest_effects_read on public.paid_rest_effects for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_date_rules_read on public.date_exemption_rules for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_leave_adjustments_read on public.employee_leave_adjustments for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_vl_entitlements_read on public.employee_vl_entitlements for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_half_days_read on public.half_day_records for select to authenticated
  using (public.admin_can_access_office(workspace,case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end));
create policy unified_admin_calendar_read on public.calendar_events for select to authenticated
  using (not is_deleted and public.admin_can_access_office(workspace,hr_scope));
create policy unified_admin_calendar_participants_read on public.calendar_event_participants
  for select to authenticated using (exists(select 1 from public.calendar_events e
    where e.id=event_id and not e.is_deleted
      and public.admin_can_access_office(e.workspace,e.hr_scope)));
create policy unified_admin_main_daily_read on public.main_daily_attendance
  for select to authenticated using (workspace='WAIS' and not is_deleted
    and public.admin_can_access_office('WAIS','MAIN'));

-- MAIN attendance has confidential Suspension columns. Table SELECT would
-- override column restrictions, including for deleted rows.
revoke select on public.main_daily_attendance from public,anon,authenticated;
revoke select (suspension_date_id,suspension_original_metrics)
  on public.main_daily_attendance from public,anon,authenticated;
grant select (id,workspace,employee_id,employee_name,raw_name,device_no,
  work_date,first_in,biometric_first_in,first_in_source,manual_first_in_note,
  last_out,biometric_last_out,biometric_last_out_at,effective_last_out_at,
  service_event_id,checkout_source,manual_checkout_note,status,late_minutes,
  late_seconds,is_half_day,undertime_minutes,source_file_id,source_file_name,
  is_deleted) on public.main_daily_attendance to authenticated;
alter policy "MAIN scope reads daily attendance" on public.main_daily_attendance
  using (auth.uid() is not null and workspace='WAIS' and not is_deleted
    and public.attendance_role() in ('HR','Admin')
    and public.attendance_workspace()='WAIS' and public.attendance_hr_scope()='MAIN');

-- Existing Admin screens do not depend on audit_logs. Confidential disciplinary
-- payloads stay HR-only, including indirect markers in other audit entities.
drop policy if exists "audit_logs: authenticated can read" on public.audit_logs;
create policy "audit_logs: authenticated can read" on public.audit_logs
  for select to authenticated using (auth.uid() is not null
    and public.attendance_role()='HR' and workspace=public.attendance_workspace()
    and ((workspace='APP' and public.attendance_hr_scope()='ITC')
      or (workspace='WAIS' and public.attendance_hr_scope()='MAIN')));
-- Approval and Service RPCs are SECURITY DEFINER and write authenticated
-- actor identity themselves. Admin clients may not fabricate direct audit rows.
create policy unified_admin_no_direct_audit_insert on public.audit_logs as restrictive
  for insert to authenticated with check (public.attendance_role() is distinct from 'Admin');

-- Existing permissive single-office policies could otherwise expose deleted
-- rows marked covered_by_suspension. A restrictive SELECT applies to all Admin
-- paths, including the two legacy Admin profiles, without changing HR Trash.
do $admin_deleted_read_guards$
declare target_table text;
begin
  foreach target_table in array array[
    'late_records','generated_undertimes','manual_undertimes','manual_late_records',
    'half_day_records','absences','exemptions','uploaded_files',
    'service_events','memo_reads'
  ] loop
    execute format('create policy %I on public.%I as restrictive for select to authenticated using (public.attendance_role() is distinct from ''Admin'' or not is_deleted)',
      'unified_admin_live_'||target_table,target_table);
  end loop;
end $admin_deleted_read_guards$;
create policy unified_admin_live_exemption_pictures on public.exemption_pictures as restrictive
  for select to authenticated using (public.attendance_role() is distinct from 'Admin'
    or exists(select 1 from public.exemptions e where e.id=exemption_id and not e.is_deleted));
create policy unified_admin_live_exemption_storage on storage.objects as restrictive
  for select to authenticated using (public.attendance_role() is distinct from 'Admin'
    or bucket_id<>'attendance-files' or (storage.foldername(name))[1]<>'exemptions'
    or exists(select 1 from public.exemption_pictures p
      join public.exemptions e on e.id=p.exemption_id
      where p.storage_path=name and not e.is_deleted and e.workspace=(storage.foldername(name))[2]));

-- Approval guards use the locked target row, never the caller's default office.
-- The balance checks and review side effects remain those of migration 075.
create or replace function public.review_typed_leave_request(
  p_id uuid,p_status text,p_classification text,p_remarks text,p_main boolean
) returns void language plpgsql security definer set search_path='' as $$
declare x public.leave_requests%rowtype; employee_key uuid; used_units integer; capacity_units integer;
  request_units integer; target_workspace text; target_scope text;
begin
  if auth.uid() is null or public.attendance_role() is distinct from 'Admin' then
    raise exception 'Only scoped Admin can review leave requests'; end if;
  if p_status is null or p_status not in ('approved','rejected') or p_main is null then
    raise exception 'Invalid review status'; end if;
  if p_main and (p_classification is null
    or p_classification not in ('excused','unexcused')) then
    raise exception 'Attendance Classification is required'; end if;
  select employee_id,workspace into employee_key,target_workspace
    from public.leave_requests where id=p_id and not is_deleted;
  target_scope:=case target_workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end;
  if employee_key is null or not public.admin_can_access_office(target_workspace,target_scope)
    or p_main is distinct from (target_workspace='WAIS') then
    raise exception 'Pending leave request in your HR scope required'; end if;
  perform 1 from public.employees where id=employee_key for update;
  select * into x from public.leave_requests where id=p_id and workspace=target_workspace
    and not is_deleted for update;
  if x.id is null or x.status<>'pending' or x.employee_id is distinct from employee_key then
    raise exception 'Pending leave request in your HR scope required'; end if;
  if not exists(select 1 from public.employees e where e.id=x.employee_id
    and e.workspace=x.workspace and e.hr_scope=target_scope and not e.is_deleted) then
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
      raise exception 'Existing Absence conflicts with this Leave; HR review required'; end if;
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

create or replace function public.review_exemption(p_id bigint,p_status text,p_remarks text default null)
returns void language plpgsql security definer set search_path='' as $$
declare x public.exemptions%rowtype; e public.employees%rowtype;
  l public.late_records%rowtype; target_scope text;
begin
  if auth.uid() is null or public.attendance_role() is distinct from 'Admin' then
    raise exception 'Only Admin can review exemptions'; end if;
  if p_status is null or p_status not in ('approved','declined') then
    raise exception 'Invalid review status'; end if;
  select * into x from public.exemptions where id=p_id and not is_deleted for update;
  target_scope:=case x.workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end;
  if x.id is null or x.approval_status is distinct from 'pending'
    or not public.admin_can_access_office(x.workspace,target_scope) then
    raise exception 'Pending exemption in your HR scope required'; end if;
  if x.submitted_by=auth.uid() then raise exception 'Self-approval is not allowed'; end if;
  if x.late_record_id is null then raise exception 'Linked late record required'; end if;
  select * into e from public.employees where id=x.employee_id and not is_deleted
    and employment_status='active' and hr_scope=target_scope and workspace=x.workspace;
  if e.id is null then raise exception 'Exemption employee is outside the Admin HR scope'; end if;
  select * into l from public.late_records where id=x.late_record_id and not is_deleted;
  if l.id is null or l.workspace is distinct from x.workspace
    or l.work_date is distinct from x.work_date
    or (l.employee_id is not null and l.employee_id is distinct from e.id)
    or (l.employee_id is null and not coalesce(
      public.employee_name_key(l.employee_name)=public.employee_name_key(e.full_name)
      or public.employee_name_key(l.employee_name)=public.employee_name_key(e.attendance_name),false)) then
    raise exception 'Linked late record is outside the exemption employee and HR scope'; end if;
  if l.employee_id is null and (select count(*) from public.employees other
    where other.workspace=x.workspace and other.hr_scope=target_scope and not other.is_deleted
      and public.employee_name_key(l.employee_name) in
        (public.employee_name_key(other.full_name),public.employee_name_key(other.attendance_name)))<>1 then
    raise exception 'Legacy late record employee is ambiguous'; end if;
  perform set_config('app.approval_review','1',true);
  update public.exemptions set approval_status=p_status,reviewed_by=auth.uid(),
    reviewed_at=now(),review_remarks=nullif(btrim(p_remarks),'') where id=x.id;
end $$;

create or replace function public.update_itc_service_authorization(
  p_id uuid,p_requested_by text,p_authorized_by text,p_approved_by text
) returns void language plpgsql security definer set search_path='' as $$
declare event_row public.service_events%rowtype;
begin
  if not public.admin_can_access_office('APP','ITC') then
    raise exception 'ITC Admin access required'; end if;
  select * into event_row from public.service_events
    where id=p_id and workspace='APP' and not is_deleted for update;
  if not found then raise exception 'APP Service record not found'; end if;
  update public.service_events set requested_by=nullif(btrim(p_requested_by),''),
    authorized_by=nullif(btrim(p_authorized_by),''),approved_by=nullif(btrim(p_approved_by),''),
    updated_by=auth.uid(),updated_at=now() where id=event_row.id;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values('APP',auth.uid(),'service_event',event_row.id::text,'update',
      jsonb_build_object('service_ref',event_row.service_ref,'authorization_only',true,
        'requested_by',nullif(btrim(p_requested_by),''),
        'authorized_by',nullif(btrim(p_authorized_by),''),
        'approved_by',nullif(btrim(p_approved_by),'')));
end $$;

-- Admin approvals and Service authorization remain SECURITY DEFINER RPCs.
-- Deny direct Admin mutations of attendance and approval source tables.
create policy unified_admin_no_late_insert on public.late_records as restrictive
  for insert to authenticated with check (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_late_update on public.late_records as restrictive
  for update to authenticated using (public.attendance_role() is distinct from 'Admin')
  with check (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_late_delete on public.late_records as restrictive
  for delete to authenticated using (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_exemption_insert on public.exemptions as restrictive
  for insert to authenticated with check (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_exemption_update on public.exemptions as restrictive
  for update to authenticated using (public.attendance_role() is distinct from 'Admin')
  with check (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_exemption_delete on public.exemptions as restrictive
  for delete to authenticated using (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_leave_insert on public.leave_requests as restrictive
  for insert to authenticated with check (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_leave_update on public.leave_requests as restrictive
  for update to authenticated using (public.attendance_role() is distinct from 'Admin')
  with check (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_leave_delete on public.leave_requests as restrictive
  for delete to authenticated using (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_absence_insert on public.absences as restrictive
  for insert to authenticated with check (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_absence_update on public.absences as restrictive
  for update to authenticated using (public.attendance_role() is distinct from 'Admin')
  with check (public.attendance_role() is distinct from 'Admin');
create policy unified_admin_no_absence_delete on public.absences as restrictive
  for delete to authenticated using (public.attendance_role() is distinct from 'Admin');

-- Existing HR uploads and manual correction RPCs retain their HR path. No
-- authenticated Admin may directly mutate attendance evidence or file history.
do $admin_write_guards$
declare target_table text;
begin
  foreach target_table in array array[
    'manual_late_records','generated_undertimes','manual_undertimes',
    'half_day_records','main_daily_attendance','uploaded_files','memo_reads'
  ] loop
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (public.attendance_role() is distinct from ''Admin'')',
      'unified_admin_no_'||target_table||'_insert',target_table);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using (public.attendance_role() is distinct from ''Admin'') with check (public.attendance_role() is distinct from ''Admin'')',
      'unified_admin_no_'||target_table||'_update',target_table);
    execute format('create policy %I on public.%I as restrictive for delete to authenticated using (public.attendance_role() is distinct from ''Admin'')',
      'unified_admin_no_'||target_table||'_delete',target_table);
  end loop;
end $admin_write_guards$;

grant execute on function public.review_exemption(bigint,text,text) to authenticated;
grant execute on function public.update_itc_service_authorization(uuid,text,text,text) to authenticated;

commit;
