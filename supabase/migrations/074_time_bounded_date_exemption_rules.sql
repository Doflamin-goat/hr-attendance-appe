-- Forward-only: retain historical date-only rules and their exemption links.
-- Legacy rules have no verified window and therefore never auto-match new Lates.
begin;

alter table public.date_exemption_rules
  add column start_time time,
  add column end_time time;

alter table public.date_exemption_rules
  add constraint date_exemption_rules_window_check
  check ((start_time is null and end_time is null)
    or (start_time is not null and end_time is not null and start_time < end_time));

-- The existing direct INSERT policy checked workspace but not HR scope.
drop policy date_exemption_rules_hr_insert on public.date_exemption_rules;
create policy date_exemption_rules_hr_insert on public.date_exemption_rules
  for insert to authenticated with check (
    auth.uid() is not null and public.attendance_role() = 'HR'
    and workspace = public.attendance_workspace()
    and public.attendance_hr_scope() =
      (case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end)
    and created_by = auth.uid()
  );

drop index public.date_exemption_rules_active_uq;
create index date_exemption_rules_active_window_idx
  on public.date_exemption_rules(workspace, exemption_date, start_time, end_time)
  where is_active and start_time is not null;

-- Serialize rule writers and Late insertion for the same workspace/date. The
-- inclusive overlap test intentionally rejects windows sharing an endpoint.
create function public.validate_date_exemption_window()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.workspace not in ('APP','WAIS') or new.exemption_date is null then
    raise exception 'A valid exemption workspace and date are required';
  end if;
  if tg_op = 'INSERT' and (new.start_time is null or new.end_time is null) then
    raise exception 'Start Time and End Time are required for new exemption rules';
  end if;
  if (new.start_time is null) <> (new.end_time is null)
    or (new.start_time is not null and new.start_time >= new.end_time) then
    raise exception 'End Time must be later than Start Time';
  end if;
  if new.is_active and new.start_time is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'date-exemption:' || new.workspace || ':' || new.exemption_date::text, 0));
    if exists(select 1 from public.date_exemption_rules r
      where r.workspace = new.workspace and r.exemption_date = new.exemption_date
        and r.is_active and r.start_time is not null
        and r.id is distinct from new.id
        and new.start_time <= r.end_time and new.end_time >= r.start_time) then
      raise exception 'This exemption window overlaps an existing active rule for this date.';
    end if;
  end if;
  return new;
end; $$;
create trigger validate_date_exemption_window
  before insert or update of workspace, exemption_date, start_time, end_time, is_active
  on public.date_exemption_rules for each row
  execute function public.validate_date_exemption_window();

-- NULL means the Late cannot be tied to a live, matching source punch.
create function public.verified_date_rule_late_time(p_late public.late_records)
returns time language sql stable security definer set search_path='' as $$
  select case
    when (p_late).employee_id is null or (p_late).source_file_id is null then null::time
    when (p_late).workspace = 'APP' and exists (
      select 1 from public.paid_rest_upload_punches q
      join public.uploaded_files f on f.id = q.source_file_id
      join public.employees e on e.id = q.employee_id
      where q.employee_id = (p_late).employee_id and q.work_date = (p_late).work_date
        and q.source_file_id::text = (p_late).source_file_id
        and q.time_in = public.parse_itc_clock_time((p_late).time_in)
        and f.workspace = 'APP' and not f.is_deleted
        and e.workspace = 'APP' and e.hr_scope = 'ITC' and not e.is_deleted
    ) then public.parse_itc_clock_time((p_late).time_in)
    when (p_late).workspace = 'WAIS' and exists (
      select 1 from public.main_daily_attendance a
      join public.uploaded_files f on f.id = a.source_file_id
      join public.employees e on e.id = a.employee_id
      where a.employee_id = (p_late).employee_id and a.work_date = (p_late).work_date
        and a.source_file_id::text = (p_late).source_file_id
        and a.first_in = public.parse_itc_clock_time((p_late).time_in)
        and a.workspace = 'WAIS' and not a.is_deleted
        and f.workspace = 'WAIS' and not f.is_deleted
        and e.workspace = 'WAIS' and e.hr_scope = 'MAIN' and not e.is_deleted
    ) then public.parse_itc_clock_time((p_late).time_in)
    else null::time
  end;
$$;

create or replace function public.apply_date_exemption_rule(p_rule_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare r public.date_exemption_rules%rowtype; l public.late_records%rowtype; n integer := 0;
begin
  select * into r from public.date_exemption_rules where id = p_rule_id and is_active for update;
  if not found then raise exception 'Active date exemption rule not found'; end if;
  if auth.uid() is null or public.attendance_role() is distinct from 'HR'
    or public.attendance_workspace() is distinct from r.workspace
    or public.attendance_hr_scope() is distinct from
      (case r.workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end) then
    raise exception 'Workspace access denied';
  end if;
  if r.start_time is null or r.end_time is null then return 0; end if;
  for l in select x.* from public.late_records x
    where x.workspace = r.workspace and x.work_date = r.exemption_date
      and not x.is_deleted and x.employee_id is not null
    order by x.id for update of x
  loop
    if public.verified_date_rule_late_time(l) between r.start_time and r.end_time then
      insert into public.exemptions(workspace, employee_id, employee_name, work_date,
        reason, informed_parties, approval_status, late_record_id, source_type, date_rule_id)
      values(r.workspace,l.employee_id,l.employee_name,l.work_date,r.reason,'{}',
        'pending',l.id,'date_rule',r.id)
      on conflict do nothing;
      n := n + 1;
    end if;
  end loop;
  return n;
end; $$;

-- Remove the public date-only entry point; otherwise clients could still
-- create unbounded active rules through the old overload.
drop function public.create_date_exemption_rule(date,text,text);
create function public.create_date_exemption_rule(
  p_date date, p_start_time time, p_end_time time, p_reason text, p_note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid; ws text := public.attendance_workspace();
begin
  if auth.uid() is null or public.attendance_role() is distinct from 'HR'
    or ws is null or ws not in ('APP','WAIS')
    or public.attendance_hr_scope() is distinct from
      (case ws when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end) then
    raise exception 'Only scoped HR can create date exemption rules';
  end if;
  if p_date is null or p_start_time is null or p_end_time is null
    or p_start_time >= p_end_time or nullif(pg_catalog.btrim(p_reason),'') is null then
    raise exception 'Date, Start Time, End Time, and Reason are required; End Time must be later';
  end if;
  insert into public.date_exemption_rules(workspace,exemption_date,start_time,end_time,reason,note,created_by)
  values(ws,p_date,p_start_time,p_end_time,pg_catalog.btrim(p_reason),
    nullif(pg_catalog.btrim(p_note),''),auth.uid()) returning id into rid;
  perform public.apply_date_exemption_rule(rid);
  return rid;
end; $$;

create or replace function public.apply_late_date_exemption_rule()
returns trigger language plpgsql security definer set search_path='' as $$
declare r public.date_exemption_rules%rowtype; late_time time;
begin
  if new.is_deleted or new.employee_id is null or new.workspace not in ('APP','WAIS') then
    return new;
  end if;
  -- An inserted Late already holds its own row lock. Do not wait here while
  -- rule creation holds the date lock and backfills that same row.
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
    'date-exemption:' || new.workspace || ':' || new.work_date::text, 0)) then
    raise exception 'Date exemption rule is being created; retry the attendance upload';
  end if;
  late_time := public.verified_date_rule_late_time(new);
  if late_time is null then return new; end if;
  select * into r from public.date_exemption_rules
    where workspace = new.workspace and exemption_date = new.work_date
      and is_active and start_time is not null
      and late_time between start_time and end_time
    order by created_at desc, id desc limit 1;
  if found then
    insert into public.exemptions(workspace, employee_id, employee_name, work_date,
      reason, informed_parties, approval_status, late_record_id, source_type, date_rule_id)
    values(new.workspace,new.employee_id,new.employee_name,new.work_date,r.reason,'{}',
      'pending',new.id,'date_rule',r.id)
    on conflict do nothing;
  end if;
  return new;
end; $$;

revoke all on function public.validate_date_exemption_window(),
  public.verified_date_rule_late_time(public.late_records),
  public.apply_date_exemption_rule(uuid),
  public.apply_late_date_exemption_rule() from public, anon, authenticated;
revoke all on function public.create_date_exemption_rule(date,time,time,text,text) from public, anon;
grant execute on function public.create_date_exemption_rule(date,time,time,text,text) to authenticated;
commit;
