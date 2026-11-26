-- REVIEW DRAFT ONLY. Forward-only; requires the reviewed deployed state through 068.
-- Do not apply automatically. Preserve and review paid_rest_069_preflight.sql first.
-- Original punches are never rewritten. Missing punches require HR review.
begin;

create table public.paid_rest_records (
  id uuid primary key default gen_random_uuid(),
  workspace text not null check (workspace in ('APP','WAIS')),
  service_event_id uuid not null references public.service_events(id),
  employee_id uuid not null references public.employees(id),
  rest_date date not null check (extract(dow from rest_date) between 1 and 6),
  remarks text,
  status text not null default 'active' check (status in ('active','revoked')),
  afternoon_review_required boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id)
);
create unique index paid_rest_one_active_employee_day
  on public.paid_rest_records(workspace,employee_id,rest_date) where status='active';

create table public.paid_rest_effects (
  id uuid primary key default gen_random_uuid(),
  paid_rest_id uuid not null references public.paid_rest_records(id),
  workspace text not null check (workspace in ('APP','WAIS')),
  employee_id uuid not null references public.employees(id),
  work_date date not null,
  table_name text not null check (table_name in
    ('half_day_records','absences','late_records','generated_undertimes','main_daily_attendance')),
  row_id text not null,
  effect_kind text not null check (effect_kind in ('suppression','saturday_minutes','main_flags')),
  original_row jsonb not null,
  applied_at timestamptz not null default now(),
  restored_at timestamptz
);
create unique index paid_rest_effect_one_owner on public.paid_rest_effects(table_name,row_id)
  where restored_at is null;
-- APP historically persisted only exceptions. Keep every matched source punch,
-- including on-time rows, so a later upload cannot resurrect an obsolete exception.
create table public.paid_rest_upload_punches (
  id uuid primary key default gen_random_uuid(),
  workspace text not null default 'APP' check (workspace='APP'),
  source_file_id uuid not null references public.uploaded_files(id),
  employee_id uuid not null references public.employees(id),
  work_date date not null,
  time_in time not null,
  recorded_at timestamptz not null default clock_timestamp(),
  recorded_by uuid not null references auth.users(id),
  unique(source_file_id,employee_id,work_date,time_in)
);
create index paid_rest_punch_day on public.paid_rest_upload_punches(employee_id,work_date,recorded_at desc);
alter table public.paid_rest_upload_punches enable row level security;
revoke all on public.paid_rest_upload_punches from public,anon,authenticated;
grant select on public.paid_rest_upload_punches to authenticated;
create policy paid_rest_punch_hr_read on public.paid_rest_upload_punches for select to authenticated using (
  auth.uid() is not null and public.attendance_role()='HR' and public.attendance_workspace()='APP'
    and public.attendance_hr_scope()='ITC'
);
alter table public.paid_rest_records enable row level security;
alter table public.paid_rest_effects enable row level security;
revoke all on public.paid_rest_records,public.paid_rest_effects from public,anon,authenticated;
grant select on public.paid_rest_records,public.paid_rest_effects to authenticated;
create policy paid_rest_hr_read on public.paid_rest_records for select to authenticated using (
  auth.uid() is not null and public.attendance_role() in ('HR','Admin')
  and workspace=public.attendance_workspace()
  and (public.attendance_role()='Admin' or public.attendance_hr_scope()=case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end)
);
create policy paid_rest_effect_hr_read on public.paid_rest_effects for select to authenticated using (
  auth.uid() is not null and public.attendance_role() in ('HR','Admin')
  and workspace=public.attendance_workspace()
  and (public.attendance_role()='Admin' or public.attendance_hr_scope()=case workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end)
);

create function public.paid_rest_require_hr(p_workspace text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_workspace is null or p_workspace not in ('APP','WAIS') or auth.uid() is null
    or public.attendance_role() is distinct from 'HR'
    or public.attendance_workspace() is distinct from p_workspace
    or public.attendance_hr_scope() is distinct from (case p_workspace when 'APP' then 'ITC' else 'MAIN' end)
  then raise exception 'HR access required for this workspace'; end if;
end $$;

create function public.paid_rest_eligible(p_event uuid,p_employee uuid,p_workspace text,p_date date)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.service_events s
    join public.service_event_employees m on m.service_event_id=s.id and m.workspace=s.workspace
    join public.employees e on e.id=m.employee_id and e.workspace=s.workspace
    where s.id=p_event and s.workspace=p_workspace and m.employee_id=p_employee
      and not s.is_deleted and s.status='completed' and s.service_end is not null
      and s.service_start<s.service_end and s.service_end<=now()
      and (s.service_start at time zone 'Asia/Manila')::date<p_date
      and (s.service_end at time zone 'Asia/Manila')::date=p_date
      and (s.service_end at time zone 'Asia/Manila')::time<time '08:00'
      and extract(dow from p_date) between 1 and 6
      and e.hr_scope=case p_workspace when 'APP' then 'ITC' when 'WAIS' then 'MAIN' end
      and not e.is_deleted and e.employment_status='active'
      and (e.start_date is null or e.start_date<=p_date));
$$;

-- Missing provenance fails closed. A dated legacy absence alone does not prove
-- which upload produced it. Deleted or superseded uploads never revive exceptions.
create function public.paid_rest_source_live(p_workspace text,p_row jsonb)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((exists(select 1 from public.uploaded_files f where f.workspace=p_workspace
    and not f.is_deleted and f.id::text=coalesce(nullif(p_row->>'source_file_id',''),
      nullif(p_row->>'source_file_id_text','')))
    and (p_workspace<>'WAIS' or not exists(select 1 from public.main_daily_attendance a
      where a.workspace='WAIS' and a.employee_id=(p_row->>'employee_id')::uuid
        and a.work_date=(p_row->>'work_date')::date and not a.is_deleted
        and a.source_file_id::text is distinct from coalesce(nullif(p_row->>'source_file_id',''),nullif(p_row->>'source_file_id_text',''))))
    and (p_workspace<>'APP' or coalesce((select q.source_file_id::text
      from public.paid_rest_upload_punches q join public.uploaded_files f on f.id=q.source_file_id
      where q.employee_id=(p_row->>'employee_id')::uuid and q.work_date=(p_row->>'work_date')::date
        and f.workspace='APP' and not f.is_deleted order by q.recorded_at desc,q.id desc limit 1),
      coalesce(nullif(p_row->>'source_file_id',''),nullif(p_row->>'source_file_id_text','')))
      =coalesce(nullif(p_row->>'source_file_id',''),nullif(p_row->>'source_file_id_text','')))),false);
$$;

create function public.reconcile_paid_rest_day(p_workspace text,p_employee uuid,p_date date)
returns void language plpgsql security definer set search_path='' as $$
declare
  grant_row public.paid_rest_records%rowtype; eff public.paid_rest_effects%rowtype;
  r record; current_row jsonb; source_clock time; afternoon_start time;
  old_guard text; old_main_guard text; old_itc_guard text;
  has_punch boolean:=false; manual_conflict boolean; source_matches boolean;
  kind text; minutes_value integer;
begin
  if p_workspace not in ('APP','WAIS') or p_workspace is null or p_employee is null or p_date is null then return; end if;
  if current_setting('watts.paid_rest_reconcile',true)='1' then return; end if;
  -- Some callers already hold a Late, Paid Rest, or Service row lock. Never
  -- wait for the day lock while holding one: another reconciler may need it.
  if not pg_try_advisory_xact_lock(hashtextextended('paid-rest:'||p_workspace||':'||p_employee::text||':'||p_date::text,0)) then
    raise exception 'Paid Rest reconciliation is busy for this employee and date; retry the operation';
  end if;
  old_guard:=current_setting('watts.paid_rest_reconcile',true);
  old_main_guard:=current_setting('watts.main_service_reconcile',true);
  old_itc_guard:=current_setting('watts.itc_service_reconcile',true);
  perform set_config('watts.paid_rest_reconcile','1',true);
  perform set_config('watts.main_service_reconcile','1',true);
  perform set_config('watts.itc_service_reconcile','1',true);
  afternoon_start:=case when extract(dow from p_date)=6 then time '11:15' else time '13:00' end;

  -- Restore only fields owned by this feature and only against the same source.
  -- Reimports, manual edits/deletes, and recycle-bin removals supersede the ledger.
  for eff in select * from public.paid_rest_effects f where f.workspace=p_workspace
    and f.employee_id=p_employee and f.work_date=p_date and f.restored_at is null for update
  loop
    execute format('select to_jsonb(x) from public.%I x where id::text=$1 and workspace=$2 for update',eff.table_name)
      into current_row using eff.row_id,p_workspace;
    source_matches:=current_row is not null
      and current_row->>'employee_id'=p_employee::text
      and current_row->>'work_date'=p_date::text
      and current_row->>'source_file_id' is not distinct from eff.original_row->>'source_file_id'
      and current_row->>'source_file_id_text' is not distinct from eff.original_row->>'source_file_id_text'
      and current_row->>'source_time_in' is not distinct from eff.original_row->>'source_time_in'
      and current_row->>'time_in' is not distinct from eff.original_row->>'time_in'
      and current_row->>'first_in' is not distinct from eff.original_row->>'first_in'
      and current_row->>'first_in_source' is not distinct from eff.original_row->>'first_in_source'
      and current_row->>'manual_first_in_at' is not distinct from eff.original_row->>'manual_first_in_at'
      and current_row->>'source_type' is not distinct from eff.original_row->>'source_type';
    manual_conflict:=case eff.table_name
      when 'half_day_records' then exists(select 1 from public.half_day_records h where h.workspace=p_workspace
        and h.employee_id=p_employee and h.work_date=p_date and h.absent_period=eff.original_row->>'absent_period'
        and h.source_type='manual')
      when 'absences' then exists(select 1 from public.absences a where a.workspace=p_workspace and a.employee_id=p_employee
        and a.work_date=p_date and a.source_type='manual' and not a.is_deleted)
        or exists(select 1 from public.main_daily_attendance a where p_workspace='WAIS' and a.workspace=p_workspace
          and a.employee_id=p_employee and a.work_date=p_date and not a.is_deleted and (a.first_in is not null or a.last_out is not null))
        or exists(select 1 from public.paid_rest_upload_punches q join public.uploaded_files f on f.id=q.source_file_id
          where p_workspace='APP' and q.employee_id=p_employee and q.work_date=p_date and not f.is_deleted)
      when 'generated_undertimes' then exists(select 1 from public.manual_undertimes u where u.workspace=p_workspace
        and u.employee_id=p_employee and u.work_date=p_date and not u.is_deleted)
      else false end;
    if source_matches and not manual_conflict and public.paid_rest_source_live(p_workspace,current_row)
      and not coalesce((current_row->>'removed_from_recycle_bin')::boolean,false) then
      if eff.effect_kind='suppression' and current_row->>'deleted_reason'='paid_rest_morning'
        and (current_row->>'is_deleted')::boolean then
        execute format('update public.%I set is_deleted=false,deleted_at=null,deleted_by=null,deleted_reason=null where id::text=$1',eff.table_name)
          using eff.row_id;
      elsif eff.effect_kind='saturday_minutes' and not (current_row->>'is_deleted')::boolean then
        update public.generated_undertimes set minutes_undertime=(eff.original_row->>'minutes_undertime')::integer
          where id::text=eff.row_id and workspace=p_workspace;
      elsif eff.effect_kind='main_flags' and not (current_row->>'is_deleted')::boolean then
        update public.main_daily_attendance set is_half_day=(eff.original_row->>'is_half_day')::boolean,
          late_minutes=(eff.original_row->>'late_minutes')::integer,late_seconds=(eff.original_row->>'late_seconds')::integer
          where id::text=eff.row_id and workspace=p_workspace;
      end if;
    end if;
    -- Retire even a stale effect whose upload is no longer live. It must not
    -- retain ownership of the row or be restored from unverified provenance.
    update public.paid_rest_effects set restored_at=now() where id=eff.id;
  end loop;

  -- Run Service before the Paid Rest pass. Service may restore its own rows;
  -- those rows must then be considered by the Paid Rest pass in this transaction.
  perform set_config('watts.main_service_reconcile',coalesce(old_main_guard,''),true);
  perform set_config('watts.itc_service_reconcile',coalesce(old_itc_guard,''),true);
  if p_workspace='WAIS' and old_main_guard is distinct from '1' then perform public.reconcile_main_service_day(p_employee,p_date);
  elsif p_workspace='APP' and old_itc_guard is distinct from '1'
    and public.attendance_role()='HR' and public.attendance_workspace()='APP' and public.attendance_hr_scope()='ITC' then
    for r in select distinct e.id from public.service_events e join public.service_event_employees m
      on m.service_event_id=e.id and m.workspace='APP' where e.workspace='APP' and m.employee_id=p_employee
      and (e.service_start at time zone 'Asia/Manila')::date<=p_date
      and coalesce((e.service_end at time zone 'Asia/Manila')::date,p_date)>=p_date
    loop perform public.reconcile_itc_service_attendance_053(r.id); end loop;
  end if;
  perform set_config('watts.main_service_reconcile','1',true);
  perform set_config('watts.itc_service_reconcile','1',true);

  select * into grant_row from public.paid_rest_records p where p.workspace=p_workspace
    and p.employee_id=p_employee and p.rest_date=p_date and p.status='active' for update;
  if grant_row.id is not null and not public.paid_rest_eligible(grant_row.service_event_id,p_employee,p_workspace,p_date) then
    update public.paid_rest_records set status='revoked',revoked_at=now(),revoked_by=auth.uid(),updated_at=now(),updated_by=auth.uid()
      where id=grant_row.id;
    insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
      values(p_workspace,auth.uid(),'paid_rest',grant_row.id::text,'eligibility_revoked',to_jsonb(grant_row));
    grant_row:=null;
  end if;
  if grant_row.id is not null then
    has_punch:=exists(select 1 from public.paid_rest_upload_punches q join public.uploaded_files f on f.id=q.source_file_id
      where p_workspace='APP' and q.employee_id=p_employee and q.work_date=p_date and not f.is_deleted and f.workspace='APP'
        and q.time_in>=afternoon_start);
    for r in
      select 'half_day_records'::text tab,h.id::text row_id,to_jsonb(h) data from public.half_day_records h
        where h.workspace=p_workspace and h.employee_id=p_employee and h.work_date=p_date
          and h.source_type in ('attendance_upload','system_generated') and h.absent_period='morning' and not h.is_deleted
      union all
      select 'absences',a.id::text,to_jsonb(a) from public.absences a
        where a.workspace=p_workspace and a.employee_id=p_employee and a.work_date=p_date and a.source_type='system_generated' and not a.is_deleted
      union all
      select 'late_records',l.id::text,to_jsonb(l) from public.late_records l
        where l.workspace=p_workspace and l.employee_id=p_employee and l.work_date=p_date and not l.is_deleted
      union all
      select 'generated_undertimes',u.id::text,to_jsonb(u) from public.generated_undertimes u
        where p_workspace='APP' and u.workspace=p_workspace and u.employee_id=p_employee and u.work_date=p_date and not u.is_deleted
      union all
      select 'main_daily_attendance',a.id::text,to_jsonb(a) from public.main_daily_attendance a
        where p_workspace='WAIS' and a.workspace=p_workspace and a.employee_id=p_employee and a.work_date=p_date and not a.is_deleted
    loop
      source_clock:=case when r.tab='half_day_records' then (r.data->>'source_time_in')::time
        when r.tab='main_daily_attendance' then (r.data->>'first_in')::time
        when r.tab in ('late_records','generated_undertimes') then public.parse_itc_clock_time(r.data->>'time_in') else null end;
      if r.tab='main_daily_attendance' and source_clock>=afternoon_start
        and public.paid_rest_source_live(p_workspace,r.data) then has_punch:=true; end if;
      kind:=null;
      if r.tab='half_day_records' then
        if source_clock>afternoon_start then
          raise exception 'Converted morning Half-Day contains an afternoon delay. Reimport original punches before granting Paid Rest';
        end if;
        kind:='suppression';
      elsif r.tab='absences' then kind:='suppression';
      elsif r.tab='late_records' and source_clock<=afternoon_start then
        if not exists(select 1 from public.manual_late_records m join public.employees e on e.id=p_employee and e.workspace=p_workspace
          where m.workspace=p_workspace and public.employee_name_key(m.employee_name) in
            (public.employee_name_key(e.full_name),public.employee_name_key(e.attendance_name))
          and m.work_date=p_date and not m.is_deleted) then kind:='suppression'; end if;
      elsif r.tab='generated_undertimes' then
        if exists(select 1 from public.manual_undertimes u where u.workspace=p_workspace and u.employee_id=p_employee
          and u.work_date=p_date and not u.is_deleted) then continue; end if;
        if source_clock<=afternoon_start then kind:='suppression';
        elsif extract(dow from p_date)=6 and source_clock<=time '15:15' then kind:='saturday_minutes'; end if;
      elsif r.tab='main_daily_attendance' and source_clock<=afternoon_start then
        if not exists(select 1 from public.half_day_records h where h.workspace=p_workspace and h.employee_id=p_employee
          and h.work_date=p_date and h.absent_period='morning' and h.source_type='manual' and not h.is_deleted)
          and not exists(select 1 from public.manual_late_records m join public.employees e on e.id=p_employee and e.workspace=p_workspace
            where m.workspace=p_workspace and public.employee_name_key(m.employee_name) in
              (public.employee_name_key(e.full_name),public.employee_name_key(e.attendance_name))
            and m.work_date=p_date and not m.is_deleted) then kind:='main_flags'; end if;
      end if;
      if kind is null then continue; end if;
      -- Exemption writers lock this same Late row before linking it. Whichever
      -- transaction obtains the row lock first determines whether the Late can
      -- be suppressed; a reviewed or pending decision always requires HR review.
      if r.tab='late_records' then
        perform 1 from public.late_records l where l.id::text=r.row_id
          and l.workspace=p_workspace and l.employee_id=p_employee
          and l.work_date=p_date and not l.is_deleted for update;
        if not found then continue; end if;
        if exists(select 1 from public.exemptions x where x.late_record_id=r.row_id::bigint) then
          raise exception 'Paid Rest cannot suppress a Late with a linked exemption; HR review required';
        end if;
      end if;
      if not public.paid_rest_source_live(p_workspace,r.data) then
        if coalesce(nullif(r.data->>'source_file_id',''),nullif(r.data->>'source_file_id_text','')) is null then
          raise exception 'Paid Rest cannot safely reconcile legacy attendance without source provenance. Reimport the employee/date first';
        end if;
        if p_workspace='APP' and r.tab<>'main_daily_attendance'
          and exists(select 1 from public.paid_rest_upload_punches q join public.uploaded_files f on f.id=q.source_file_id
            where q.employee_id=p_employee and q.work_date=p_date and not f.is_deleted and f.workspace='APP') then
          execute format('update public.%I set is_deleted=true,deleted_at=now(),deleted_by=$2,deleted_reason=''paid_rest_superseded_upload'' where id::text=$1',r.tab)
            using r.row_id,auth.uid();
          insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
            values(p_workspace,auth.uid(),r.tab,r.row_id,'paid_rest_superseded_upload',r.data);
        end if;
        continue;
      end if;
      if exists(select 1 from public.paid_rest_effects x where x.table_name=r.tab and x.row_id=r.row_id and x.restored_at is null) then continue; end if;
      insert into public.paid_rest_effects(paid_rest_id,workspace,employee_id,work_date,table_name,row_id,effect_kind,original_row)
        values(grant_row.id,p_workspace,p_employee,p_date,r.tab,r.row_id,kind,r.data);
      if kind='suppression' then
        execute format('update public.%I set is_deleted=true,deleted_at=now(),deleted_by=$2,deleted_reason=''paid_rest_morning'' where id::text=$1',r.tab)
          using r.row_id,auth.uid();
      elsif kind='saturday_minutes' then
        minutes_value:=greatest(0,floor(extract(epoch from (source_clock-afternoon_start))/60)::integer);
        update public.generated_undertimes set minutes_undertime=minutes_value where id::text=r.row_id and workspace=p_workspace;
      else
        update public.main_daily_attendance set is_half_day=false,late_minutes=0,late_seconds=0 where id::text=r.row_id and workspace=p_workspace;
      end if;
    end loop;
    update public.paid_rest_records set afternoon_review_required=not has_punch and not exists(
      select 1 from public.half_day_records h where h.workspace=p_workspace and h.employee_id=p_employee
        and h.work_date=p_date and h.absent_period='afternoon' and h.source_type='manual' and not h.is_deleted)
      where id=grant_row.id;
  end if;
  perform set_config('watts.main_service_reconcile',coalesce(old_main_guard,''),true);
  perform set_config('watts.itc_service_reconcile',coalesce(old_itc_guard,''),true);
  perform set_config('watts.paid_rest_reconcile',coalesce(old_guard,''),true);
end $$;

create function public.record_itc_upload_punches(p_source_file_id uuid,p_punches jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare r jsonb; d record; source_date date; source_time time; source_employee uuid;
begin
  perform public.paid_rest_require_hr('APP');
  if not exists(select 1 from public.uploaded_files f where f.id=p_source_file_id and f.workspace='APP' and not f.is_deleted)
    or p_punches is null or jsonb_typeof(p_punches)<>'array' then raise exception 'Active APP upload and punch array required'; end if;
  for r in select value from jsonb_array_elements(p_punches) loop
    source_employee:=(r->>'employeeId')::uuid; source_date:=(r->>'workDate')::date; source_time:=(r->>'timeIn')::time;
    if source_employee is null or source_date is null or source_time is null or source_date>(now() at time zone 'Asia/Manila')::date
      or not exists(select 1 from public.employees e where e.id=source_employee and e.workspace='APP' and e.hr_scope='ITC'
        and not e.is_deleted and e.employment_status='active' and (e.start_date is null or e.start_date<=source_date)) then
      raise exception 'Each punch requires an active APP ITC employee, valid date and original time'; end if;
    insert into public.paid_rest_upload_punches(source_file_id,employee_id,work_date,time_in,recorded_by)
      values(p_source_file_id,source_employee,source_date,source_time,auth.uid()) on conflict do nothing;
  end loop;
  for d in select distinct q.employee_id,q.work_date from public.paid_rest_upload_punches q where q.source_file_id=p_source_file_id
    order by q.employee_id,q.work_date
  loop
    if exists(select 1 from public.paid_rest_records p where p.workspace='APP' and p.employee_id=d.employee_id and p.rest_date=d.work_date) then
      perform public.reconcile_paid_rest_day('APP',d.employee_id,d.work_date);
    end if;
  end loop;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values('APP',auth.uid(),'attendance_upload',p_source_file_id::text,'record_source_punches',jsonb_build_object('punch_count',jsonb_array_length(p_punches)));
end $$;

create function public.create_paid_rest_records(p_service_event_id uuid,p_employee_ids uuid[],p_rest_date date,p_remarks text default null)
returns void language plpgsql security definer set search_path='' as $$
declare s public.service_events%rowtype; employee uuid; new_id uuid;
begin
  select * into s from public.service_events where id=p_service_event_id for update;
  perform public.paid_rest_require_hr(s.workspace);
  if p_rest_date is null or coalesce(cardinality(p_employee_ids),0)=0
    or exists(select 1 from unnest(p_employee_ids) x where x is null)
    or (select count(distinct x) from unnest(p_employee_ids) x)<>cardinality(p_employee_ids)
  then raise exception 'Select distinct assigned employees and a valid rest date'; end if;
  foreach employee in array p_employee_ids loop
    if not public.paid_rest_eligible(s.id,employee,s.workspace,p_rest_date) then
      raise exception 'Paid Rest requires an assigned active employee and completed overnight Service ending before 08:00 Manila'; end if;
  end loop;
  for employee in select x from unnest(p_employee_ids) x order by x loop
    if not pg_try_advisory_xact_lock(hashtextextended('paid-rest:'||s.workspace||':'||employee::text||':'||p_rest_date::text,0)) then
      raise exception 'Paid Rest reconciliation is busy for this employee and date; retry the operation';
    end if;
    insert into public.paid_rest_records(workspace,service_event_id,employee_id,rest_date,remarks,created_by)
      values(s.workspace,s.id,employee,p_rest_date,nullif(btrim(p_remarks),''),auth.uid()) returning id into new_id;
    perform public.reconcile_paid_rest_day(s.workspace,employee,p_rest_date);
    insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
      values(s.workspace,auth.uid(),'paid_rest',new_id::text,'create',jsonb_build_object('service_event_id',s.id,'employee_id',employee,'rest_date',p_rest_date,'remarks',p_remarks));
  end loop;
end $$;

create function public.update_paid_rest_record(p_id uuid,p_rest_date date,p_remarks text default null)
returns void language plpgsql security definer set search_path='' as $$
declare p public.paid_rest_records%rowtype;
begin
  select * into p from public.paid_rest_records where id=p_id for update;
  perform public.paid_rest_require_hr(p.workspace);
  if p.status is distinct from 'active' or not public.paid_rest_eligible(p.service_event_id,p.employee_id,p.workspace,p_rest_date) then
    raise exception 'Active eligible Paid Rest required'; end if;
  update public.paid_rest_records set rest_date=p_rest_date,remarks=nullif(btrim(p_remarks),''),updated_by=auth.uid(),updated_at=now() where id=p.id;
  perform public.reconcile_paid_rest_day(p.workspace,p.employee_id,p.rest_date);
  if p.rest_date is distinct from p_rest_date then perform public.reconcile_paid_rest_day(p.workspace,p.employee_id,p_rest_date); end if;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(p.workspace,auth.uid(),'paid_rest',p.id::text,'update',jsonb_build_object('before',to_jsonb(p),'rest_date',p_rest_date,'remarks',p_remarks));
end $$;

create function public.revoke_paid_rest_record(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare p public.paid_rest_records%rowtype;
begin
  select * into p from public.paid_rest_records where id=p_id for update;
  perform public.paid_rest_require_hr(p.workspace);
  if p.status is distinct from 'active' then raise exception 'Active Paid Rest required'; end if;
  update public.paid_rest_records set status='revoked',revoked_at=now(),revoked_by=auth.uid(),updated_by=auth.uid(),updated_at=now() where id=p.id;
  perform public.reconcile_paid_rest_day(p.workspace,p.employee_id,p.rest_date);
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(p.workspace,auth.uid(),'paid_rest',p.id::text,'revoke',to_jsonb(p));
end $$;

-- AFTER triggers retain original row identity and run after existing Service hooks.
create function public.paid_rest_attendance_changed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if current_setting('watts.paid_rest_reconcile',true) is distinct from '1' then
    if tg_op<>'INSERT' and exists(select 1 from public.paid_rest_records p where p.workspace=old.workspace
      and p.employee_id=old.employee_id and p.rest_date=old.work_date) then
      perform public.reconcile_paid_rest_day(old.workspace,old.employee_id,old.work_date);
    end if;
    if tg_op<>'DELETE' and (tg_op='INSERT' or new.workspace is distinct from old.workspace
      or new.employee_id is distinct from old.employee_id or new.work_date is distinct from old.work_date)
      and exists(select 1 from public.paid_rest_records p where p.workspace=new.workspace
      and p.employee_id=new.employee_id and p.rest_date=new.work_date) then
      perform public.reconcile_paid_rest_day(new.workspace,new.employee_id,new.work_date);
    end if;
  end if;
  return null;
end $$;
create trigger zz_paid_rest_half_day after insert or update or delete on public.half_day_records for each row execute function public.paid_rest_attendance_changed();
create trigger zz_paid_rest_absence after insert or update or delete on public.absences for each row execute function public.paid_rest_attendance_changed();
create trigger zz_paid_rest_late after insert or update or delete on public.late_records for each row execute function public.paid_rest_attendance_changed();
create trigger zz_paid_rest_undertime after insert or update or delete on public.generated_undertimes for each row execute function public.paid_rest_attendance_changed();
create trigger zz_paid_rest_daily after insert or update or delete on public.main_daily_attendance for each row execute function public.paid_rest_attendance_changed();

-- Deferred membership hooks see the final employee set, not update_service_event's
-- temporary DELETE/INSERT interval. Eligibility loss revokes, never silently moves a grant.
create function public.paid_rest_source_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare p record; changed jsonb; prior jsonb;
begin
  if tg_op<>'DELETE' then changed:=to_jsonb(new); end if;
  if tg_op<>'INSERT' then prior:=to_jsonb(old); end if;
  for p in select distinct x.workspace,x.employee_id,x.rest_date from public.paid_rest_records x
    where (tg_table_name='service_events' and x.service_event_id::text in (changed->>'id',prior->>'id'))
       or (tg_table_name='service_event_employees' and x.service_event_id::text in (changed->>'service_event_id',prior->>'service_event_id')
         and x.employee_id::text in (changed->>'employee_id',prior->>'employee_id'))
       or (tg_table_name='employees' and x.employee_id::text in (changed->>'id',prior->>'id'))
       or (tg_table_name='uploaded_files' and (exists(select 1 from public.paid_rest_effects f
          where f.paid_rest_id=x.id and coalesce(f.original_row->>'source_file_id',f.original_row->>'source_file_id_text')
            in (changed->>'id',prior->>'id'))
         or exists(select 1 from public.paid_rest_upload_punches q where q.employee_id=x.employee_id and q.work_date=x.rest_date
           and q.source_file_id::text in (changed->>'id',prior->>'id'))))
    order by x.workspace,x.employee_id,x.rest_date
  loop perform public.reconcile_paid_rest_day(p.workspace,p.employee_id,p.rest_date); end loop;
  return null;
end $$;
create constraint trigger zz_paid_rest_service after insert or update or delete on public.service_events
  deferrable initially deferred for each row execute function public.paid_rest_source_changed();
create constraint trigger zz_paid_rest_membership after insert or update or delete on public.service_event_employees
  deferrable initially deferred for each row execute function public.paid_rest_source_changed();
create constraint trigger zz_paid_rest_employee after update or delete on public.employees
  deferrable initially deferred for each row execute function public.paid_rest_source_changed();
create constraint trigger zz_paid_rest_upload after update or delete on public.uploaded_files
  deferrable initially deferred for each row execute function public.paid_rest_source_changed();

-- One callable signature; six-argument SQL callers continue through trailing defaults.
drop function public.create_generated_half_day(text,text,date,text,text,text);
create function public.create_generated_half_day(p_workspace text,p_employee_name text,p_date date,p_period text,p_reason text,
  p_source_file_name text default null,p_source_file_id uuid default null,p_source_time_in time default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare e public.employees%rowtype; match_count integer; new_id uuid; old_late record;
begin
  perform public.paid_rest_require_hr(p_workspace);
  -- APP generation is part of the atomic upload only. The authenticated WAIS
  -- client still calls this RPC directly and remains subject to the HR guard.
  if p_workspace='APP' and current_setting('watts.itc_atomic_upload',true) is distinct from '1' then
    raise exception 'APP generated Half-Day requires the atomic attendance upload';
  end if;
  if p_period is distinct from 'morning' or p_date is null or extract(dow from p_date)=0 then
    raise exception 'Generated attendance requires a working-day morning period'; end if;
  select count(*) into match_count from public.employees x where x.workspace=p_workspace
    and x.hr_scope=case p_workspace when 'APP' then 'ITC' else 'MAIN' end and not x.is_deleted and x.employment_status='active'
    and public.employee_name_key(x.full_name)=public.employee_name_key(p_employee_name);
  if match_count<>1 then raise exception 'One unambiguous active employee required'; end if;
  select * into e from public.employees x where x.workspace=p_workspace
    and x.hr_scope=case p_workspace when 'APP' then 'ITC' else 'MAIN' end and not x.is_deleted and x.employment_status='active'
    and public.employee_name_key(x.full_name)=public.employee_name_key(p_employee_name);
  -- Older MAIN alias-resolution callers supply six arguments. Their canonical
  -- daily row supplies provenance before the AFTER reconciliation trigger fires.
  if p_workspace='WAIS' and p_source_file_id is null then
    select a.source_file_id,coalesce(p_source_time_in,a.first_in) into p_source_file_id,p_source_time_in
      from public.main_daily_attendance a where a.workspace='WAIS' and a.employee_id=e.id and a.work_date=p_date
        and not a.is_deleted and a.source_file_name is not distinct from p_source_file_name;
  end if;
  if p_source_file_id is not null and not exists(select 1 from public.uploaded_files f where f.id=p_source_file_id
    and f.workspace=p_workspace and not f.is_deleted) then raise exception 'Active source upload required'; end if;
  perform public.lock_undertime_identity(p_workspace,e.id,p_date);
  select id into new_id from public.half_day_records h where h.workspace=p_workspace and h.employee_id=e.id
    and h.work_date=p_date and h.absent_period='morning' and h.source_type='manual';
  if new_id is not null then return new_id; end if;
  update public.generated_undertimes set is_deleted=true,deleted_at=now(),deleted_reason='reclassified_as_half_day'
    where workspace=p_workspace and employee_id=e.id and work_date=p_date and not is_deleted;
  -- Match the exemption insertion trigger's Late-row lock. Any linked status
  -- belongs to HR review, including pending, approved, and declined history.
  for old_late in select l.id from public.late_records l where l.workspace=p_workspace
    and l.employee_id=e.id and l.work_date=p_date and not l.is_deleted order by l.id for update
  loop
    if exists(select 1 from public.exemptions x where x.late_record_id=old_late.id) then
      raise exception 'Generated Half-Day cannot suppress a Late with a linked exemption; HR review required';
    end if;
  end loop;
  update public.late_records set is_deleted=true,deleted_at=now(),deleted_reason='reclassified_as_half_day'
    where workspace=p_workspace and employee_id=e.id and work_date=p_date and not is_deleted;
  insert into public.half_day_records(workspace,employee_id,employee_name,work_date,absent_period,scheduled_start,scheduled_end,
    reason,created_by,source_type,source_file_name,source_file_id,source_file_id_text,source_time_in)
  values(p_workspace,e.id,e.full_name,p_date,'morning',case when extract(dow from p_date)=6 then time '07:00' else time '08:00' end,
    case when extract(dow from p_date)=6 then time '11:00' else time '12:00' end,coalesce(nullif(btrim(p_reason),''),'Generated from attendance upload'),
    auth.uid(),'attendance_upload',p_source_file_name,p_source_file_id,p_source_file_id::text,p_source_time_in)
  on conflict(employee_id,work_date,absent_period) do update set
    employee_name=excluded.employee_name,scheduled_start=excluded.scheduled_start,scheduled_end=excluded.scheduled_end,
    reason=excluded.reason,source_type=excluded.source_type,source_file_name=excluded.source_file_name,
    source_file_id=excluded.source_file_id,source_file_id_text=excluded.source_file_id_text,source_time_in=excluded.source_time_in,
    is_deleted=false,deleted_at=null,deleted_by=null,deleted_reason=null,restored_at=now(),restored_by=auth.uid(),removed_from_recycle_bin=false
  where public.half_day_records.workspace=p_workspace and public.half_day_records.source_type<>'manual'
  returning id into new_id;
  if new_id is null then raise exception 'Existing Half-Day takes precedence'; end if;
  return new_id;
end $$;

-- Every APP/WAIS exemption writer (manual submission and date-rule backfill/trigger)
-- must lock its Late before linking it. This serializes with upload replacement
-- and Paid Rest suppression:
-- either the exemption commits first and blocks replacement, or the upload
-- commits first and the link to its superseded Late is rejected.
create function public.protect_app_exemption_late_link()
returns trigger language plpgsql security definer set search_path='' as $$
declare linked_late_id bigint;
begin
  if new.workspace not in ('APP','WAIS') or new.late_record_id is null then return new; end if;
  if tg_op='UPDATE' then
    if new.late_record_id is not distinct from old.late_record_id
      and new.workspace is not distinct from old.workspace
      and new.work_date is not distinct from old.work_date then return new; end if;
  end if;
  select l.id into linked_late_id from public.late_records l
    where l.id=new.late_record_id and l.workspace=new.workspace and l.work_date=new.work_date
      and not l.is_deleted for update;
  if linked_late_id is null then
    raise exception 'Active Late in the exemption workspace required before creating a linked exemption';
  end if;
  return new;
end $$;
create trigger protect_app_exemption_late_link
  before insert or update of late_record_id,workspace,work_date on public.exemptions
  for each row execute function public.protect_app_exemption_late_link();
revoke all on function public.protect_app_exemption_late_link() from public,anon,authenticated;

-- One RPC call is one PostgreSQL transaction. The private request table is the
-- concurrency gate: a conflicting INSERT waits for the first upload to finish.
create table public.itc_attendance_upload_requests (
  upload_id uuid primary key,
  payload jsonb not null,
  uploaded_file_id uuid not null unique references public.uploaded_files(id) deferrable initially deferred,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.itc_attendance_upload_requests enable row level security;
revoke all on public.itc_attendance_upload_requests from public,anon,authenticated;

create function public.save_itc_attendance_upload(
  p_upload_id uuid,p_file_name text,p_storage_path text,p_punches jsonb,
  p_lates jsonb,p_undertimes jsonb,p_half_days jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  authoritative_payload jsonb;
  prior public.itc_attendance_upload_requests%rowtype;
  item jsonb;
  employee uuid;
  employee_name text;
  day date;
  punch_time time;
  half_day_employee uuid;
  source_day record;
  old_late record;
begin
  perform public.paid_rest_require_hr('APP');
  if p_upload_id is null or nullif(btrim(p_file_name),'') is null
    or p_punches is null or jsonb_typeof(p_punches)<>'array'
    or p_lates is null or jsonb_typeof(p_lates)<>'array'
    or p_undertimes is null or jsonb_typeof(p_undertimes)<>'array'
    or p_half_days is null or jsonb_typeof(p_half_days)<>'array'
    or (jsonb_array_length(p_punches)+jsonb_array_length(p_lates)
      +jsonb_array_length(p_undertimes)+jsonb_array_length(p_half_days))=0
    or (p_storage_path is not null and left(p_storage_path,length('APP/'||p_upload_id::text||'-'))
      <> 'APP/'||p_upload_id::text||'-')
  then raise exception 'Valid APP upload key, filename, payload arrays and source path required'; end if;

  -- Only data that determines database attendance is authoritative. Storage is
  -- best-effort and must not make an otherwise identical retry fail.
  authoritative_payload:=jsonb_build_object('workspace','APP','fileName',p_file_name,
    'punches',p_punches,'lates',p_lates,'undertimes',p_undertimes,'halfDays',p_half_days);
  insert into public.itc_attendance_upload_requests(upload_id,payload,uploaded_file_id,created_by)
    values(p_upload_id,authoritative_payload,p_upload_id,auth.uid())
    on conflict(upload_id) do nothing;
  if not found then
    select * into prior from public.itc_attendance_upload_requests where upload_id=p_upload_id for update;
    if prior.payload is distinct from authoritative_payload then
      raise exception 'Upload retry key was already used with a different attendance payload'; end if;
    if not exists(select 1 from public.uploaded_files f where f.id=prior.uploaded_file_id
      and f.workspace='APP' and not f.is_deleted) then
      raise exception 'Original APP upload is no longer active; retry cannot recreate it'; end if;
    return prior.uploaded_file_id;
  end if;

  -- Serialize competing APP uploads by canonical employee/day. Acquire locks in
  -- one order so a different retry key cannot leave two active generated Lates.
  for source_day in
    select distinct (p->>'employeeId')::uuid as employee_id,(p->>'workDate')::date as work_date
    from jsonb_array_elements(p_punches) p
    order by employee_id,work_date
  loop
    if source_day.employee_id is null or source_day.work_date is null then
      raise exception 'Each APP source punch requires a resolved employee and date';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(
      'itc-late:APP:'||source_day.employee_id::text||':'||source_day.work_date::text,0));
  end loop;
  -- Obtain each Paid Rest day gate before locking any existing Late row.
  -- A competing reconciliation fails fast instead of waiting with row locks.
  for source_day in
    select distinct (p->>'employeeId')::uuid as employee_id,(p->>'workDate')::date as work_date
    from jsonb_array_elements(p_punches) p
    order by employee_id,work_date
  loop
    if not pg_try_advisory_xact_lock(hashtextextended(
      'paid-rest:APP:'||source_day.employee_id::text||':'||source_day.work_date::text,0)) then
      raise exception 'Paid Rest reconciliation is busy for this employee and date; retry the upload';
    end if;
  end loop;

  -- A reviewed or pending decision belongs to its original Late ID. Require HR
  -- review rather than moving that decision or creating another pending request.
  for source_day in
    select distinct (p->>'employeeId')::uuid as employee_id,(p->>'workDate')::date as work_date
    from jsonb_array_elements(p_punches) p
  loop
    select e.full_name into employee_name from public.employees e where e.id=source_day.employee_id
      and e.workspace='APP' and e.hr_scope='ITC';
    -- Names are only used to detect unresolved legacy rows, never to select a
    -- Late for automatic replacement without its canonical employee UUID.
    if exists(select 1 from public.late_records l where l.workspace='APP'
      and l.employee_id is null and l.work_date=source_day.work_date and not l.is_deleted
      and public.employee_name_key(l.employee_name) in
        (select public.employee_name_key(e.full_name) from public.employees e where e.id=source_day.employee_id
         union select public.employee_name_key(e.attendance_name) from public.employees e
           where e.id=source_day.employee_id and e.attendance_name is not null)) then
      raise exception 'APP Late for employee % on % has unresolved legacy identity; HR review required',
        coalesce(employee_name,source_day.employee_id::text),source_day.work_date;
    end if;
    if exists(select 1 from public.exemptions x where x.workspace='APP'
      and x.employee_id=source_day.employee_id and x.work_date=source_day.work_date
      and x.approval_status='pending') then
      raise exception 'APP Late for employee % on % has a pending exemption; HR review required',
        coalesce(employee_name,source_day.employee_id::text),source_day.work_date;
    end if;
    for old_late in select l.id,l.source_file_id from public.late_records l
      where l.workspace='APP' and l.employee_id=source_day.employee_id
        and l.work_date=source_day.work_date and not l.is_deleted
      for update
    loop
      if exists(select 1 from public.exemptions x where x.late_record_id=old_late.id) then
        raise exception 'APP Late for employee % on % has a linked exemption; HR review required',
          coalesce(employee_name,source_day.employee_id::text),source_day.work_date;
      end if;
      if not exists(select 1 from public.uploaded_files f where f.id::text=old_late.source_file_id
        and f.workspace='APP' and not f.is_deleted) then
        raise exception 'APP Late for employee % on % lacks reliable upload provenance; HR review required',
          coalesce(employee_name,source_day.employee_id::text),source_day.work_date;
      end if;
      update public.late_records set is_deleted=true,deleted_at=now(),deleted_by=auth.uid(),
        deleted_reason='superseded_by_new_upload',removed_from_recycle_bin=false
        where id=old_late.id and workspace='APP' and not is_deleted;
    end loop;
  end loop;

  insert into public.uploaded_files(id,workspace,file_name,storage_path)
    values(p_upload_id,'APP',p_file_name,p_storage_path);
  -- This existing function validates every source punch and performs Paid Rest
  -- reconciliation inside the same transaction.
  perform public.record_itc_upload_punches(p_upload_id,p_punches);

  if exists(select 1 from (
    select p->>'employeeId' as employee_id,p->>'workDate' as work_date,count(*) as n
    from jsonb_array_elements(p_lates) p group by 1,2 having count(*)>1
  ) duplicates) then
    raise exception 'Only one generated Late per APP employee and work date is allowed';
  end if;

  for item in select value from jsonb_array_elements(p_lates) loop
    employee:=nullif(item->>'employeeId','')::uuid;
    day:=(item->>'workDate')::date;
    punch_time:=(item->>'timeIn')::time;
    if employee is null then raise exception 'Late row requires a resolved APP ITC employee UUID'; end if;
    select e.full_name into employee_name from public.employees e where e.id=employee
      and e.workspace='APP' and e.hr_scope='ITC' and not e.is_deleted and e.employment_status='active'
      and (e.start_date is null or e.start_date<=day);
    if employee_name is null then raise exception 'Late row employee is not active in APP ITC'; end if;
    if day is null or punch_time is null or nullif(btrim(item->>'employeeName'),'') is null
      or (item->>'minutesLate')::integer<0 or (item->>'secondsLate')::integer<0
      or (item->>'totalSecondsLate')::integer<0
      or (item->>'minutesLate') is null or (item->>'secondsLate') is null
      or (item->>'totalSecondsLate') is null
      or not exists(select 1 from public.paid_rest_upload_punches q
        where q.source_file_id=p_upload_id and q.employee_id=employee and q.work_date=day and q.time_in=punch_time)
    then raise exception 'Late row requires a valid APP ITC identity, date, time and source punch'; end if;
    insert into public.late_records(workspace,employee_id,employee_name,work_date,time_in,
      minutes_late,seconds_late,total_seconds_late,source_file_id,source_file_name)
    values('APP',employee,employee_name,day,item->>'timeIn',
      (item->>'minutesLate')::integer,(item->>'secondsLate')::integer,
      (item->>'totalSecondsLate')::integer,p_upload_id::text,p_file_name);
  end loop;

  for item in select value from jsonb_array_elements(p_undertimes) loop
    employee:=nullif(item->>'employeeId','')::uuid;
    day:=(item->>'workDate')::date;
    punch_time:=(item->>'timeIn')::time;
    if employee is null then raise exception 'Undertime row requires a resolved APP ITC employee UUID'; end if;
    select e.full_name into employee_name from public.employees e where e.id=employee
      and e.workspace='APP' and e.hr_scope='ITC' and not e.is_deleted and e.employment_status='active'
      and (e.start_date is null or e.start_date<=day);
    if employee_name is null then raise exception 'Undertime row employee is not active in APP ITC'; end if;
    if day is null or punch_time is null or nullif(btrim(item->>'employeeName'),'') is null
      or (item->>'minutesUndertime') is not null and (item->>'minutesUndertime')::integer<0
      or not exists(select 1 from public.paid_rest_upload_punches q
        where q.source_file_id=p_upload_id and q.employee_id=employee and q.work_date=day and q.time_in=punch_time)
    then raise exception 'Undertime row requires a valid APP ITC identity, date, time and source punch'; end if;
    -- The existing active employee/day uniqueness rule permits a newer upload
    -- to replace an older generated exception. Manual records are untouched.
    if employee is not null then
      perform public.lock_undertime_identity('APP',employee,day);
      update public.generated_undertimes set is_deleted=true,deleted_at=now(),
        deleted_reason='superseded_by_new_upload',removed_from_recycle_bin=false
        where workspace='APP' and employee_id=employee and work_date=day and not is_deleted
          and source_file_id is distinct from p_upload_id::text;
    end if;
    insert into public.generated_undertimes(workspace,employee_id,employee_name,work_date,time_in,
      minutes_undertime,source_file_id,source_file_name)
    values('APP',employee,employee_name,day,item->>'timeIn',
      (item->>'minutesUndertime')::integer,p_upload_id::text,p_file_name);
  end loop;

  perform set_config('watts.itc_atomic_upload','1',true);
  for item in select value from jsonb_array_elements(p_half_days) loop
    day:=(item->>'workDate')::date;
    punch_time:=(item->>'sourceTimeIn')::time;
    select e.id into half_day_employee from public.employees e where e.workspace='APP'
      and e.hr_scope='ITC' and not e.is_deleted and e.employment_status='active'
      and public.employee_name_key(e.full_name)=public.employee_name_key(item->>'employeeName');
    if day is null or punch_time is null or half_day_employee is null
      or not exists(select 1 from public.paid_rest_upload_punches q where q.source_file_id=p_upload_id
        and q.employee_id=half_day_employee and q.work_date=day and q.time_in=punch_time)
    then raise exception 'Half-Day row requires an active APP ITC employee and source punch'; end if;
    perform public.create_generated_half_day('APP',item->>'employeeName',day,item->>'period',
      item->>'reason',p_file_name,p_upload_id,punch_time);
  end loop;
  return p_upload_id;
end $$;

revoke all on function public.paid_rest_require_hr(text),public.paid_rest_eligible(uuid,uuid,text,date),
  public.paid_rest_source_live(text,jsonb),public.reconcile_paid_rest_day(text,uuid,date),
  public.paid_rest_attendance_changed(),public.paid_rest_source_changed() from public,anon,authenticated;
revoke all on function public.create_paid_rest_records(uuid,uuid[],date,text),public.update_paid_rest_record(uuid,date,text),
  public.revoke_paid_rest_record(uuid),public.create_generated_half_day(text,text,date,text,text,text,uuid,time),
  public.record_itc_upload_punches(uuid,jsonb),
  public.save_itc_attendance_upload(uuid,text,text,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_paid_rest_records(uuid,uuid[],date,text),public.update_paid_rest_record(uuid,date,text),
  public.revoke_paid_rest_record(uuid),public.create_generated_half_day(text,text,date,text,text,text,uuid,time),
  public.save_itc_attendance_upload(uuid,text,text,jsonb,jsonb,jsonb,jsonb) to authenticated;
commit;
