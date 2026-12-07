-- 082: Resolve the local fx record / SQL table alias collision in historical reconciliation.
-- CREATE OR REPLACE preserves the existing function ACL and dependent RPC contracts.
begin;

create or replace function public.correct_suspension_dates(p_id uuid,p_dates date[],p_reason text,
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
    if exists(select 1 from public.suspension_effects effect_row where effect_row.suspension_date_id=sd.id and effect_row.employee_id=s.employee_id
      and effect_row.work_date=d and effect_row.reconciled_at is null and effect_row.source_file_id is null)
    then raise exception 'Missing original attendance provenance on %; manual HR resolution required',d; end if;
    if s.workspace='APP' and exists(select 1 from public.suspension_effects effect_row
      where effect_row.suspension_date_id=sd.id and effect_row.employee_id=s.employee_id and effect_row.work_date=d and effect_row.reconciled_at is null)
      and not exists(select 1 from public.paid_rest_upload_punches p
        join public.uploaded_files f on f.id=p.source_file_id and f.workspace='APP' and not f.is_deleted
        where p.employee_id=s.employee_id and p.work_date=d)
    then raise exception 'Missing original APP punches on %; manual HR resolution required',d; end if;
    if s.workspace='WAIS' and exists(select 1 from public.suspension_effects effect_row
      where effect_row.suspension_date_id=sd.id and effect_row.employee_id=s.employee_id and effect_row.work_date=d and effect_row.reconciled_at is null
        and effect_row.table_name<>'absences')
      and not exists(select 1 from public.main_daily_attendance m
        join public.uploaded_files f on f.id=m.source_file_id and f.workspace='WAIS' and not f.is_deleted
        where m.employee_id=s.employee_id and m.work_date=d and not m.is_deleted)
    then raise exception 'Missing original MAIN daily attendance on %; manual HR resolution required',d; end if;
    -- A newer live source can supersede an older effect, but a deleted sole
    -- source cannot be used as evidence for automatic restoration.
    if exists(select 1 from public.suspension_effects effect_row where effect_row.employee_id=s.employee_id
      and effect_row.suspension_date_id=sd.id and effect_row.work_date=d and effect_row.reconciled_at is null and effect_row.source_file_id is not null
      and not exists(select 1 from public.uploaded_files f where f.id::text=effect_row.source_file_id
        and f.workspace=s.workspace and not f.is_deleted))
      and not exists(select 1 from public.paid_rest_upload_punches p
        join public.uploaded_files f on f.id=p.source_file_id and not f.is_deleted
        where s.workspace='APP' and p.employee_id=s.employee_id and p.work_date=d)
      and not exists(select 1 from public.main_daily_attendance m
        join public.uploaded_files f on f.id=m.source_file_id and not f.is_deleted
        where s.workspace='WAIS' and m.employee_id=s.employee_id and m.work_date=d and not m.is_deleted)
    then raise exception 'Deleted attendance source on %; manual HR resolution required',d; end if;
    perform 1 from public.uploaded_files f where f.workspace=s.workspace and not f.is_deleted
      and f.id::text in (select effect_row.source_file_id from public.suspension_effects effect_row
        where effect_row.suspension_date_id=sd.id and effect_row.reconciled_at is null)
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

commit;

