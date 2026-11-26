-- Forward-only Paid Rest legacy Half-Day reconciliation.
begin;

alter table public.paid_rest_effects drop constraint paid_rest_effects_effect_kind_check;
alter table public.paid_rest_effects add constraint paid_rest_effects_effect_kind_check
  check (effect_kind in ('suppression','saturday_minutes','main_flags','half_day_paid','undertime_paid','half_day_created'));

create or replace function public.reconcile_paid_rest_day(p_workspace text,p_employee uuid,p_date date)
returns void language plpgsql security definer set search_path='' as $$
declare
  grant_row public.paid_rest_records%rowtype; eff public.paid_rest_effects%rowtype;
  sat_undertime public.generated_undertimes%rowtype; sat_main public.main_daily_attendance%rowtype;
  sat_half_day public.half_day_records%rowtype; sat_employee_name text;
  r record; current_row jsonb; source_clock time; afternoon_start time;
  old_guard text; old_main_guard text; old_itc_guard text;
  has_punch boolean:=false; wais_return_in_window boolean:=false;
  manual_conflict boolean; source_matches boolean;
  kind text; minutes_value integer; full_morning boolean; legacy_half_day boolean; sat_created boolean;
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
    -- A Half-Day created solely for a verified Saturday Paid Rest punch is
    -- retired on revocation or recalculation. Changed source/HR fields are
    -- left intact; only this feature's link is cleared.
    if eff.effect_kind='half_day_created' and current_row->>'paid_rest_id'=eff.paid_rest_id::text then
      if source_matches and not coalesce((current_row->>'is_deleted')::boolean,false)
        and current_row->>'reason' is not distinct from eff.original_row->>'reason'
        and current_row->>'scheduled_start' is not distinct from eff.original_row->>'scheduled_start'
        and current_row->>'scheduled_end' is not distinct from eff.original_row->>'scheduled_end' then
        update public.half_day_records set is_deleted=true,deleted_at=now(),deleted_by=auth.uid(),
          deleted_reason='paid_rest_reconcile_reset',paid_rest_id=null
          where id::text=eff.row_id and workspace=p_workspace and paid_rest_id=eff.paid_rest_id;
      else
        update public.half_day_records set paid_rest_id=null
          where id::text=eff.row_id and workspace=p_workspace and paid_rest_id=eff.paid_rest_id;
      end if;
    end if;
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
          else q.time_in>=time '12:00' end));
    -- The APP importer classifies Saturday 11:01-11:15 as Undertime. A real
    -- source punch in the Paid Rest window gets a feature-owned morning
    -- Half-Day; its original Undertime is suppressed by the loop below.
    sat_undertime:=null;
    if p_workspace='APP' and extract(dow from p_date)=6 and full_morning
      and not exists(select 1 from public.manual_undertimes m where m.workspace='APP'
        and m.employee_id=p_employee and m.work_date=p_date and not m.is_deleted) then
      select u.* into sat_undertime from public.generated_undertimes u
        join public.paid_rest_upload_punches q on q.employee_id=u.employee_id
          and q.work_date=u.work_date and q.source_file_id::text=u.source_file_id
          and q.time_in=public.parse_itc_clock_time(u.time_in)
        join public.uploaded_files f on f.id=q.source_file_id and f.workspace='APP' and not f.is_deleted
        where u.workspace='APP' and u.employee_id=p_employee and u.work_date=p_date and not u.is_deleted
          and q.time_in>time '11:00' and q.time_in<=time '11:15'
          and public.paid_rest_source_live('APP',to_jsonb(u))
        order by q.recorded_at desc,q.id desc limit 1 for update of u;
    end if;
    if sat_undertime.id is not null then
      sat_created:=false;
      select h.* into sat_half_day from public.half_day_records h where h.workspace='APP'
        and h.employee_id=p_employee and h.work_date=p_date and h.absent_period='morning' for update;
      if sat_half_day.id is null then
        insert into public.half_day_records(workspace,employee_id,employee_name,work_date,absent_period,
          scheduled_start,scheduled_end,reason,created_by,source_type,source_file_name,source_file_id,
          source_file_id_text,source_time_in,source_generated_undertime_id,paid_rest_id)
        values('APP',p_employee,sat_undertime.employee_name,p_date,'morning',time '07:00',time '11:00',
          'Paid Rest - Morning',auth.uid(),'system_generated',sat_undertime.source_file_name,
          sat_undertime.source_file_id::uuid,sat_undertime.source_file_id,
          public.parse_itc_clock_time(sat_undertime.time_in),sat_undertime.id::text,grant_row.id)
        returning * into sat_half_day;
        sat_created:=true;
      elsif sat_half_day.is_deleted and sat_half_day.deleted_reason='paid_rest_reconcile_reset'
        and sat_half_day.source_type='system_generated' then
        update public.half_day_records set employee_name=sat_undertime.employee_name,
          reason='Paid Rest - Morning',source_file_name=sat_undertime.source_file_name,
          source_file_id=sat_undertime.source_file_id::uuid,source_file_id_text=sat_undertime.source_file_id,
          source_time_in=public.parse_itc_clock_time(sat_undertime.time_in),
          source_generated_undertime_id=sat_undertime.id::text,paid_rest_id=grant_row.id,
          is_deleted=false,deleted_at=null,deleted_by=null,deleted_reason=null
          where id=sat_half_day.id and workspace='APP' returning * into sat_half_day;
        sat_created:=true;
      elsif sat_half_day.is_deleted then
        raise exception 'Existing deleted morning Half-Day requires HR review before Paid Rest can classify this Saturday punch';
      end if;
      if sat_created then
        insert into public.paid_rest_effects(paid_rest_id,workspace,employee_id,work_date,table_name,row_id,effect_kind,original_row)
          values(grant_row.id,'APP',p_employee,p_date,'half_day_records',sat_half_day.id::text,
            'half_day_created',to_jsonb(sat_half_day));
        insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
          values('APP',auth.uid(),'half_day',sat_half_day.id::text,'paid_rest_saturday_half_day',
            jsonb_build_object('paid_rest_id',grant_row.id,'source_undertime_id',sat_undertime.id));
      end if;
    end if;
    -- WAIS stores the verified first-in on the canonical daily row. Keep that
    -- biometric value untouched while representing the same Saturday window.
    sat_main:=null;
    if p_workspace='WAIS' and extract(dow from p_date)=6 and full_morning then
      select a.* into sat_main from public.main_daily_attendance a where a.workspace='WAIS'
        and a.employee_id=p_employee and a.work_date=p_date and not a.is_deleted
        and a.first_in>time '11:00' and a.first_in<=time '11:15'
        and a.first_in_source='biometric' and a.manual_first_in_at is null
        and public.paid_rest_source_live('WAIS',to_jsonb(a))
        order by a.id limit 1 for update;
    end if;
    if sat_main.id is not null then
      sat_created:=false;
      select e.full_name into sat_employee_name from public.employees e where e.id=p_employee
        and e.workspace='WAIS' and e.hr_scope='MAIN' and not e.is_deleted;
      select h.* into sat_half_day from public.half_day_records h where h.workspace='WAIS'
        and h.employee_id=p_employee and h.work_date=p_date and h.absent_period='morning' for update;
      if sat_half_day.id is null then
        insert into public.half_day_records(workspace,employee_id,employee_name,work_date,absent_period,
          scheduled_start,scheduled_end,reason,created_by,source_type,source_file_name,source_file_id,
          source_file_id_text,source_time_in,paid_rest_id)
        values('WAIS',p_employee,sat_employee_name,p_date,'morning',time '07:00',time '11:00',
          'Paid Rest - Morning',auth.uid(),'attendance_upload',sat_main.source_file_name,
          sat_main.source_file_id,sat_main.source_file_id::text,sat_main.first_in,grant_row.id)
        returning * into sat_half_day;
        sat_created:=true;
      elsif sat_half_day.is_deleted and sat_half_day.deleted_reason='paid_rest_reconcile_reset'
        and sat_half_day.source_type='attendance_upload' then
        update public.half_day_records set employee_name=sat_employee_name,
          reason='Paid Rest - Morning',source_file_name=sat_main.source_file_name,
          source_file_id=sat_main.source_file_id,source_file_id_text=sat_main.source_file_id::text,
          source_time_in=sat_main.first_in,paid_rest_id=grant_row.id,
          is_deleted=false,deleted_at=null,deleted_by=null,deleted_reason=null
          where id=sat_half_day.id and workspace='WAIS' returning * into sat_half_day;
        sat_created:=true;
      elsif sat_half_day.is_deleted then
        raise exception 'Existing deleted morning Half-Day requires HR review before Paid Rest can classify this Saturday punch';
      end if;
      if sat_created then
        insert into public.paid_rest_effects(paid_rest_id,workspace,employee_id,work_date,table_name,row_id,effect_kind,original_row)
          values(grant_row.id,'WAIS',p_employee,p_date,'half_day_records',sat_half_day.id::text,
            'half_day_created',to_jsonb(sat_half_day));
        insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
          values('WAIS',auth.uid(),'half_day',sat_half_day.id::text,'paid_rest_saturday_half_day',
            jsonb_build_object('paid_rest_id',grant_row.id,'source_attendance_id',sat_main.id));
      end if;
    end if;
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
      legacy_half_day:=r.tab='half_day_records' and (
        coalesce(nullif(r.data->>'source_file_id',''),nullif(r.data->>'source_file_id_text','')) is null
        or nullif(r.data->>'source_time_in','') is null);
      if r.tab='main_daily_attendance' and
        (case when extract(dow from p_date)=6 then source_clock>=time '11:00'
          else source_clock>=time '12:00' end)
        and source_clock<=afternoon_start
        and r.data->>'first_in_source'='biometric'
        and r.data->>'manual_first_in_at' is null
        and public.paid_rest_source_live(p_workspace,r.data) then wais_return_in_window:=true; end if;
      kind:=null;
      if r.tab='half_day_records' then
        if full_morning and (legacy_half_day or
          (source_clock is not null
            and (case when extract(dow from p_date)=6 then source_clock>=time '11:00'
              else source_clock>=time '12:00' end)
            and source_clock<=afternoon_start)) then kind:='half_day_paid';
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
        and r.data->>'first_in_source' is distinct from 'manual'
        and r.data->>'manual_first_in_at' is null
        and not ((case when extract(dow from p_date)=6 then source_clock>=time '11:00'
          else source_clock>=time '12:00' end)
          and source_clock<=afternoon_start) then
        if not exists(select 1 from public.half_day_records h where h.workspace=p_workspace and h.employee_id=p_employee
          and h.work_date=p_date and h.absent_period='morning' and h.source_type='manual' and not h.is_deleted)
          and not exists(select 1 from public.manual_late_records m join public.employees e on e.id=p_employee and e.workspace=p_workspace
            where m.workspace=p_workspace and public.employee_name_key(m.employee_name) in
              (public.employee_name_key(e.full_name),public.employee_name_key(e.attendance_name))
            and m.work_date=p_date and not m.is_deleted) then kind:='main_flags'; end if;
      end if;
      if kind is null then continue; end if;
      -- A verified post-cutoff Half-Day can be removed only when its real
      -- punch already has the corresponding generated Undertime. Never leave
      -- the employee with neither classification after a legacy import.
      if p_workspace='APP' and r.tab='half_day_records' and kind='suppression'
        and source_clock>afternoon_start
        and public.paid_rest_source_live(p_workspace,r.data)
        and not exists(select 1 from public.generated_undertimes u where u.workspace='APP'
          and u.employee_id=p_employee and u.work_date=p_date and not u.is_deleted
          and u.source_file_id=coalesce(nullif(r.data->>'source_file_id',''),nullif(r.data->>'source_file_id_text',''))
          and public.parse_itc_clock_time(u.time_in)=source_clock) then
        raise exception 'Post-cutoff Half-Day has no matching generated Undertime; HR review or verified reimport required';
      end if;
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
      -- Attaching an explicit HR Paid Rest decision to an existing morning
      -- Half-Day does not infer a punch or change any source columns.
      if not (kind='half_day_paid' and legacy_half_day)
        and not public.paid_rest_source_live(p_workspace,r.data) then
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
    -- WAIS first-in after the return cutoff is an HR review, never checkout
    -- Undertime. Unverified/missing first-in also needs review. APP retains
    -- its existing punch and manual afternoon Half-Day rule.
    update public.paid_rest_records set afternoon_review_required=case when p_workspace='WAIS'
      then not wais_return_in_window else not has_punch and not exists(
        select 1 from public.half_day_records h where h.workspace=p_workspace and h.employee_id=p_employee
          and h.work_date=p_date and h.absent_period='afternoon' and h.source_type='manual' and not h.is_deleted) end
      where id=grant_row.id;
  end if;
  perform set_config('watts.main_service_reconcile',coalesce(old_main_guard,''),true);
  perform set_config('watts.itc_service_reconcile',coalesce(old_itc_guard,''),true);
  perform set_config('watts.paid_rest_reconcile',coalesce(old_guard,''),true);
end $$;

commit;
