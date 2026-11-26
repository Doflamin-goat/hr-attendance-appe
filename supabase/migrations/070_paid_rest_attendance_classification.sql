-- Forward-only Paid Rest classification and editable-period compatibility.
-- Migration 069 is live; this script does not rewrite historical attendance.
begin;

alter table public.paid_rest_records
  add column rest_start time,
  add column rest_end time,
  add constraint paid_rest_period_pair check (
    (rest_start is null and rest_end is null) or
    (rest_start is not null and rest_end is not null and rest_start<rest_end
      and extract(dow from rest_date) between 1 and 6
      and rest_end<=case when extract(dow from rest_date)=6 then time '11:15' else time '12:00' end)
  );

alter table public.half_day_records
  add column paid_rest_id uuid references public.paid_rest_records(id);
create index half_day_paid_rest_link_idx on public.half_day_records(paid_rest_id)
  where paid_rest_id is not null;
alter table public.generated_undertimes
  add column paid_rest_id uuid references public.paid_rest_records(id);
create index generated_undertime_paid_rest_link_idx on public.generated_undertimes(paid_rest_id)
  where paid_rest_id is not null;

alter table public.paid_rest_effects drop constraint paid_rest_effects_effect_kind_check;
alter table public.paid_rest_effects add constraint paid_rest_effects_effect_kind_check
  check (effect_kind in ('suppression','saturday_minutes','main_flags','half_day_paid','undertime_paid'));

create function public.paid_rest_validate_period(p_date date,p_start time,p_end time)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_date is null or extract(dow from p_date) not between 1 and 6
    or p_start is null or p_end is null or p_start>=p_end
    or p_end>(case when extract(dow from p_date)=6 then time '11:15' else time '12:00' end) then
    raise exception 'Paid Rest requires a valid same-day morning period';
  end if;
end $$;

create or replace function public.reconcile_paid_rest_day(p_workspace text,p_employee uuid,p_date date)
returns void language plpgsql security definer set search_path='' as $$
declare
  grant_row public.paid_rest_records%rowtype; eff public.paid_rest_effects%rowtype;
  r record; current_row jsonb; source_clock time; afternoon_start time;
  old_guard text; old_main_guard text; old_itc_guard text;
  has_punch boolean:=false; manual_conflict boolean; source_matches boolean;
  kind text; minutes_value integer; full_morning boolean;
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
    -- The marker belongs to this effect even if a reupload changed source
    -- columns on the same row. Clear only our link before retiring the ledger.
    if eff.effect_kind='half_day_paid' and current_row->>'paid_rest_id'=eff.paid_rest_id::text then
      update public.half_day_records set paid_rest_id=null where id::text=eff.row_id
        and workspace=p_workspace and paid_rest_id=eff.paid_rest_id
        and source_type in ('attendance_upload','system_generated');
    end if;
    if eff.effect_kind in ('saturday_minutes','undertime_paid')
      and current_row->>'paid_rest_id'=eff.paid_rest_id::text then
      update public.generated_undertimes set paid_rest_id=null where id::text=eff.row_id
        and workspace=p_workspace and paid_rest_id=eff.paid_rest_id;
    end if;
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
    -- Only a period covering the full scheduled morning can label a whole
    -- morning Half-Day as paid. Partial periods never erase uncovered absence.
    full_morning:=coalesce(grant_row.rest_start,case when extract(dow from p_date)=6 then time '07:00' else time '08:00' end)
      <=case when extract(dow from p_date)=6 then time '07:00' else time '08:00' end
      and coalesce(grant_row.rest_end,case when extract(dow from p_date)=6 then time '11:15' else time '12:00' end)
      >=case when extract(dow from p_date)=6 then time '11:15' else time '12:00' end;
    has_punch:=exists(select 1 from public.paid_rest_upload_punches q join public.uploaded_files f on f.id=q.source_file_id
      where p_workspace='APP' and q.employee_id=p_employee and q.work_date=p_date and not f.is_deleted and f.workspace='APP'
        and (case when extract(dow from p_date)=6 then q.time_in>=time '11:00'
          else q.time_in>=time '12:01' end));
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
      if r.tab='main_daily_attendance' and
        (case when extract(dow from p_date)=6 then source_clock>=time '11:00'
          else source_clock>=time '12:01' end)
        and public.paid_rest_source_live(p_workspace,r.data) then has_punch:=true; end if;
      kind:=null;
      if r.tab='half_day_records' then
        if full_morning and source_clock is not null
          and (case when extract(dow from p_date)=6 then source_clock>=time '11:00'
            else source_clock>=time '12:01' end)
          and source_clock<=afternoon_start then kind:='half_day_paid';
        elsif full_morning then kind:='suppression';
        end if;
      elsif r.tab='absences' and full_morning then kind:='suppression';
      elsif r.tab='late_records' and (
        (full_morning and source_clock<=afternoon_start) or source_clock between
        coalesce(grant_row.rest_start,case when extract(dow from p_date)=6 then time '07:00' else time '08:00' end)
        and coalesce(grant_row.rest_end,case when extract(dow from p_date)=6 then time '11:15' else time '12:00' end)) then
        if not exists(select 1 from public.manual_late_records m join public.employees e on e.id=p_employee and e.workspace=p_workspace
          where m.workspace=p_workspace and public.employee_name_key(m.employee_name) in
            (public.employee_name_key(e.full_name),public.employee_name_key(e.attendance_name))
          and m.work_date=p_date and not m.is_deleted) then kind:='suppression'; end if;
      elsif r.tab='generated_undertimes' then
        if exists(select 1 from public.manual_undertimes u where u.workspace=p_workspace and u.employee_id=p_employee
          and u.work_date=p_date and not u.is_deleted) then continue; end if;
        if (full_morning and source_clock<=afternoon_start) or source_clock between
          coalesce(grant_row.rest_start,case when extract(dow from p_date)=6 then time '07:00' else time '08:00' end)
          and coalesce(grant_row.rest_end,case when extract(dow from p_date)=6 then time '11:15' else time '12:00' end) then kind:='suppression';
        elsif full_morning and extract(dow from p_date)=6 and source_clock<=time '15:15' then kind:='saturday_minutes';
        elsif full_morning and source_clock>afternoon_start then kind:='undertime_paid'; end if;
      elsif r.tab='main_daily_attendance' and full_morning and source_clock<=afternoon_start
        and not ((case when extract(dow from p_date)=6 then source_clock>=time '11:00'
          else source_clock>=time '12:01' end)
          and source_clock<=afternoon_start) then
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
      elsif kind='half_day_paid' then
        update public.half_day_records set paid_rest_id=grant_row.id
          where id::text=r.row_id and workspace=p_workspace and not is_deleted;
      elsif kind='saturday_minutes' then
        minutes_value:=greatest(0,floor(extract(epoch from (source_clock-afternoon_start))/60)::integer);
        update public.generated_undertimes set minutes_undertime=minutes_value,paid_rest_id=grant_row.id
          where id::text=r.row_id and workspace=p_workspace;
      elsif kind='undertime_paid' then
        update public.generated_undertimes set paid_rest_id=grant_row.id
          where id::text=r.row_id and workspace=p_workspace and not is_deleted;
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


-- Replace old callable signatures rather than leaving ambiguous RPC overloads.
drop function public.create_paid_rest_records(uuid,uuid[],date,text);
create function public.create_paid_rest_records(
  p_service_event_id uuid,p_employee_ids uuid[],p_rest_date date,
  p_rest_start time,p_rest_end time,p_remarks text)
returns void language plpgsql security definer set search_path='' as $$
declare s public.service_events%rowtype; employee uuid; new_id uuid;
begin
  select * into s from public.service_events where id=p_service_event_id for update;
  perform public.paid_rest_require_hr(s.workspace);
  perform public.paid_rest_validate_period(p_rest_date,p_rest_start,p_rest_end);
  if coalesce(cardinality(p_employee_ids),0)=0
    or exists(select 1 from unnest(p_employee_ids) x where x is null)
    or (select count(distinct x) from unnest(p_employee_ids) x)<>cardinality(p_employee_ids)
  then raise exception 'Select distinct assigned employees'; end if;
  foreach employee in array p_employee_ids loop
    if not public.paid_rest_eligible(s.id,employee,s.workspace,p_rest_date) then
      raise exception 'Paid Rest requires an assigned active employee and completed overnight Service'; end if;
  end loop;
  for employee in select x from unnest(p_employee_ids) x order by x loop
    if not pg_try_advisory_xact_lock(hashtextextended('paid-rest:'||s.workspace||':'||employee::text||':'||p_rest_date::text,0)) then
      raise exception 'Paid Rest reconciliation is busy for this employee and date; retry the operation'; end if;
    insert into public.paid_rest_records(workspace,service_event_id,employee_id,rest_date,rest_start,rest_end,remarks,created_by)
      values(s.workspace,s.id,employee,p_rest_date,p_rest_start,p_rest_end,nullif(btrim(p_remarks),''),auth.uid())
      returning id into new_id;
    perform public.reconcile_paid_rest_day(s.workspace,employee,p_rest_date);
    insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
      values(s.workspace,auth.uid(),'paid_rest',new_id::text,'create',
        jsonb_build_object('service_event_id',s.id,'employee_id',employee,'rest_date',p_rest_date,
          'rest_start',p_rest_start,'rest_end',p_rest_end,'remarks',p_remarks));
  end loop;
end $$;

drop function public.update_paid_rest_record(uuid,date,text);
create function public.update_paid_rest_record(
  p_id uuid,p_employee_ids uuid[],p_rest_date date,p_rest_start time,p_rest_end time,p_remarks text)
returns void language plpgsql security definer set search_path='' as $$
declare p public.paid_rest_records%rowtype; s public.service_events%rowtype;
  employee uuid; old_row public.paid_rest_records%rowtype; new_id uuid;
begin
  select * into p from public.paid_rest_records where id=p_id;
  perform public.paid_rest_require_hr(p.workspace);
  if p.id is null then raise exception 'Active Paid Rest required'; end if;
  select * into s from public.service_events where id=p.service_event_id for update;
  select * into p from public.paid_rest_records where id=p_id for update;
  if p.status is distinct from 'active' or p.rest_date is distinct from p_rest_date then
    raise exception 'Active Paid Rest and original Service date required'; end if;
  perform public.paid_rest_validate_period(p_rest_date,p_rest_start,p_rest_end);
  if coalesce(cardinality(p_employee_ids),0)=0
    or exists(select 1 from unnest(p_employee_ids) x where x is null)
    or (select count(distinct x) from unnest(p_employee_ids) x)<>cardinality(p_employee_ids)
  then raise exception 'Select distinct assigned employees'; end if;
  foreach employee in array p_employee_ids loop
    if not public.paid_rest_eligible(s.id,employee,p.workspace,p_rest_date) then
      raise exception 'Paid Rest requires an assigned active employee and completed overnight Service'; end if;
  end loop;
  -- Lock every affected employee/day in UUID order before any row mutation.
  for employee in
    select x from (
      select unnest(p_employee_ids) x union
      select r.employee_id from public.paid_rest_records r where r.service_event_id=s.id
        and r.rest_date=p_rest_date and r.status='active'
    ) q order by x
  loop
    if not pg_try_advisory_xact_lock(hashtextextended('paid-rest:'||p.workspace||':'||employee::text||':'||p_rest_date::text,0)) then
      raise exception 'Paid Rest reconciliation is busy for this employee and date; retry the operation'; end if;
  end loop;
  for old_row in select * from public.paid_rest_records r where r.service_event_id=s.id
    and r.rest_date=p_rest_date and r.status='active' order by r.employee_id for update
  loop
    if old_row.employee_id=any(p_employee_ids) then
      update public.paid_rest_records set rest_start=p_rest_start,rest_end=p_rest_end,
        remarks=nullif(btrim(p_remarks),''),updated_by=auth.uid(),updated_at=now() where id=old_row.id;
    else
      update public.paid_rest_records set status='revoked',revoked_at=now(),revoked_by=auth.uid(),
        updated_by=auth.uid(),updated_at=now() where id=old_row.id;
    end if;
    perform public.reconcile_paid_rest_day(p.workspace,old_row.employee_id,p_rest_date);
    insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
      values(p.workspace,auth.uid(),'paid_rest',old_row.id::text,
        case when old_row.employee_id=any(p_employee_ids) then 'update' else 'revoke' end,
        jsonb_build_object('before',to_jsonb(old_row),'rest_start',p_rest_start,'rest_end',p_rest_end,'remarks',p_remarks));
  end loop;
  for employee in select x from unnest(p_employee_ids) x order by x loop
    if not exists(select 1 from public.paid_rest_records r where r.service_event_id=s.id
      and r.employee_id=employee and r.rest_date=p_rest_date and r.status='active') then
      insert into public.paid_rest_records(workspace,service_event_id,employee_id,rest_date,rest_start,rest_end,remarks,created_by)
        values(p.workspace,s.id,employee,p_rest_date,p_rest_start,p_rest_end,nullif(btrim(p_remarks),''),auth.uid())
        returning id into new_id;
      perform public.reconcile_paid_rest_day(p.workspace,employee,p_rest_date);
      insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
        values(p.workspace,auth.uid(),'paid_rest',new_id::text,'create',
          jsonb_build_object('service_event_id',s.id,'employee_id',employee,'rest_date',p_rest_date,
            'rest_start',p_rest_start,'rest_end',p_rest_end,'remarks',p_remarks));
    end if;
  end loop;
end $$;

revoke all on function public.paid_rest_validate_period(date,time,time),
  public.create_paid_rest_records(uuid,uuid[],date,time,time,text),
  public.update_paid_rest_record(uuid,uuid[],date,time,time,text) from public,anon,authenticated;
grant execute on function public.create_paid_rest_records(uuid,uuid[],date,time,time,text),
  public.update_paid_rest_record(uuid,uuid[],date,time,time,text) to authenticated;
commit;
