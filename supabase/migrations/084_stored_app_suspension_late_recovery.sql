-- 084: Validated stored APP Late snapshot recovery.
-- Forward-only draft; manual review required. Depends on 083.
begin;

create or replace function public.correct_suspension_dates(p_id uuid,p_dates date[],p_reason text,
  p_confirm_impact boolean,p_expected_impact jsonb,p_verified_app_late jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.suspensions%rowtype; sd public.suspension_dates%rowtype;
  fx public.suspension_effects%rowtype; d date; v_impact jsonb; v_conflicts jsonb; item jsonb;
  v_latest_source text; v_restored text; v_snapshot jsonb; v_half public.half_day_records%rowtype;
  v_columns text; v_values text; v_active_row boolean; v_current jsonb;
  v_attested_date date; v_attested_source text; v_attested_effect_id bigint;
  v_attested_snapshot jsonb; v_attested_file_name text; v_attested_time time;
  v_stored_snapshot boolean;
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
  if p_verified_app_late is not null then
    v_stored_snapshot:=p_verified_app_late->>'evidence_mode'='stored_snapshot';
    if s.workspace<>'APP' or s.hr_scope<>'ITC' or cardinality(p_dates)<>1
      or jsonb_typeof(p_verified_app_late)<>'object'
      or p_verified_app_late->>'confirmed' is distinct from 'true'
      or (p_verified_app_late ? 'evidence_mode' and not coalesce(v_stored_snapshot,false))
      or (not coalesce(v_stored_snapshot,false) and (
        nullif(btrim(p_verified_app_late->>'sheet_name'),'') is null
        or length(p_verified_app_late->>'sheet_name')>120
        or nullif(p_verified_app_late->>'row_number','') is null
        or (p_verified_app_late->>'row_number') !~ '^[1-9][0-9]{0,5}$'))
      or nullif(p_verified_app_late->>'time_in','') is null
      or (p_verified_app_late->>'time_in') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$'
      or nullif(p_verified_app_late->>'source_file_id','') is null
    then raise exception 'APP source verification is incomplete'; end if;
    v_attested_date:=p_dates[1];
    v_attested_source:=p_verified_app_late->>'source_file_id';
    v_attested_time:=(p_verified_app_late->>'time_in')::time;
    if p_verified_app_late->>'date' is distinct from v_attested_date::text then
      raise exception 'APP source date differs from reviewed date'; end if;
    -- Hold both live and deleted upload rows stable until reconciliation commits.
    perform 1 from public.uploaded_files f where f.workspace='APP' and f.id::text in (
      select e.source_file_id from public.suspension_effects e
        join public.suspension_dates day_row on day_row.id=e.suspension_date_id
        where day_row.suspension_id=p_id and day_row.work_date=v_attested_date
          and e.reconciled_at is null)
      order by f.id for share;
    select f.file_name into v_attested_file_name from public.uploaded_files f
      where f.id::text=v_attested_source and f.workspace='APP' and not f.is_deleted for share;
    if v_attested_file_name is null then
      raise exception 'Verified APP upload is deleted or unavailable on %',v_attested_date; end if;
    select * into sd from public.suspension_dates day_row
      where day_row.suspension_id=p_id and day_row.employee_id=s.employee_id
        and day_row.work_date=v_attested_date and day_row.state='effective';
    if exists(select 1 from public.paid_rest_upload_punches p
      join public.uploaded_files f on f.id=p.source_file_id and f.workspace='APP' and not f.is_deleted
      where p.employee_id=s.employee_id and p.work_date=v_attested_date)
    then raise exception 'Original APP punches now exist; use standard recovery'; end if;
    if (select count(*) from public.suspension_effects e
      where e.suspension_date_id=sd.id and e.reconciled_at is null
        and e.source_file_id=v_attested_source)<>1
    then raise exception 'APP source is not unique on %; manual HR resolution required',v_attested_date; end if;
    if (select count(*) from public.suspension_effects e
      join public.uploaded_files f on f.id::text=e.source_file_id
        and f.workspace='APP' and not f.is_deleted
      where e.suspension_date_id=sd.id and e.reconciled_at is null)<>1
    then raise exception 'Multiple active APP attendance sources on %; manual HR resolution required',v_attested_date; end if;
    select e.id,e.original_row into v_attested_effect_id,v_attested_snapshot
      from public.suspension_effects e where e.suspension_date_id=sd.id
        and e.reconciled_at is null and e.source_file_id=v_attested_source
        and e.table_name='late_records' and e.effect_kind='prevented';
    if v_attested_effect_id is null then
      raise exception 'Active APP source has no prevented Late Record on %',v_attested_date; end if;
    if coalesce(btrim(v_attested_snapshot->>'time_in'),'') !~*
      '^(([01]?[0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]|(0?[1-9]|1[0-2]):[0-5][0-9]:[0-5][0-9] +(AM|PM))$'
    then raise exception 'Stored APP Time In is invalid or ambiguous on %',v_attested_date; end if;
    if v_attested_snapshot->>'workspace' is distinct from 'APP'
      or v_attested_snapshot->>'work_date' is distinct from v_attested_date::text
      or v_attested_snapshot->>'source_file_id' is distinct from v_attested_source
      or v_attested_snapshot->>'source_file_name' is distinct from v_attested_file_name
      or coalesce(v_attested_snapshot->>'is_deleted','false')<>'false'
      or nullif(v_attested_snapshot->>'time_in','') is null
      or nullif(v_attested_snapshot->>'minutes_late','') is null
      or nullif(v_attested_snapshot->>'seconds_late','') is null
      or nullif(v_attested_snapshot->>'total_seconds_late','') is null
      or (v_attested_snapshot->>'time_in')::time is distinct from v_attested_time
      or (v_attested_snapshot->>'employee_id' is distinct from s.employee_id::text
        and not (v_attested_snapshot->>'employee_id' is null and
          public.suspension_legacy_name_matches(s.employee_id,'APP',v_attested_snapshot->>'employee_name')))
      or (v_attested_snapshot->>'minutes_late') !~ '^[0-9]{1,5}$'
      or (v_attested_snapshot->>'seconds_late') !~ '^[0-9]{1,2}$'
      or (v_attested_snapshot->>'total_seconds_late') !~ '^[0-9]{1,7}$'
      or (v_attested_snapshot->>'seconds_late')::int>=60
      or (v_attested_snapshot->>'total_seconds_late')::int<=0
      or (v_attested_snapshot->>'total_seconds_late')::int
        <> (v_attested_snapshot->>'minutes_late')::int*60
           +(v_attested_snapshot->>'seconds_late')::int
    then raise exception 'APP Late snapshot conflicts with source evidence on %',v_attested_date; end if;
    if exists(select 1 from public.suspension_effects e
      left join public.uploaded_files f on f.id::text=e.source_file_id and f.workspace='APP'
      where e.suspension_date_id=sd.id and e.reconciled_at is null and e.id<>v_attested_effect_id
        and (e.table_name<>'late_records' or e.effect_kind<>'prevented'
          or f.id is null or not f.is_deleted
          or e.original_row->>'workspace' is distinct from 'APP'
          or e.original_row->>'work_date' is distinct from v_attested_date::text
          or e.original_row->>'source_file_id' is distinct from e.source_file_id
          or e.original_row->>'source_file_name' is distinct from f.file_name
          or coalesce(e.original_row->>'is_deleted','false')<>'false'
          or e.original_row->>'time_in' is distinct from v_attested_snapshot->>'time_in'
          or e.original_row->>'minutes_late' is distinct from v_attested_snapshot->>'minutes_late'
          or e.original_row->>'seconds_late' is distinct from v_attested_snapshot->>'seconds_late'
          or e.original_row->>'total_seconds_late' is distinct from v_attested_snapshot->>'total_seconds_late'
          or (e.original_row->>'employee_id' is distinct from s.employee_id::text
            and not (e.original_row->>'employee_id' is null and
              public.suspension_legacy_name_matches(s.employee_id,'APP',e.original_row->>'employee_name')))))
    then raise exception 'APP attendance effects disagree on %; manual HR resolution required',v_attested_date; end if;
    if exists(select 1 from public.late_records l where l.workspace='APP'
      and l.work_date=v_attested_date and not l.is_deleted
      and (l.employee_id=s.employee_id or (l.employee_id is null and
        public.suspension_legacy_name_matches(s.employee_id,'APP',l.employee_name))))
    then raise exception 'Existing Late Record conflicts on %',v_attested_date; end if;
  end if;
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
    if s.workspace='APP' and d is distinct from v_attested_date and exists(select 1 from public.suspension_effects effect_row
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
    if d is distinct from v_attested_date and exists(select 1 from public.suspension_effects effect_row where effect_row.employee_id=s.employee_id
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
      if d=v_attested_date and fx.id<>v_attested_effect_id then continue; end if;
      -- Only the latest live uploaded source for each record class is eligible.
      select f.id::text into v_latest_source from public.suspension_effects other
        join public.uploaded_files f on f.id::text=other.source_file_id
          and f.workspace=s.workspace and not f.is_deleted
        where other.suspension_date_id=sd.id and other.reconciled_at is null
          and other.table_name=fx.table_name
          and (fx.table_name<>'half_day_records' or
            other.original_row->>'absent_period'=fx.original_row->>'absent_period')
        order by f.uploaded_at desc,other.recorded_at desc,other.id desc limit 1;
      if fx.id is distinct from v_attested_effect_id and fx.source_file_id is distinct from v_latest_source then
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
      if fx.id is distinct from v_attested_effect_id and not exists(select 1 from public.main_daily_attendance m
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
        'impact',v_impact,'attendance_conflicts',v_conflicts)
      ||case when p_verified_app_late is null then '{}'::jsonb else
        jsonb_build_object('verified_app_late',jsonb_build_object(
          'evidence_mode',case when v_stored_snapshot then 'stored_snapshot' else 'excel_verified' end,
          'date',v_attested_date,'source_file_id',v_attested_source,
          'sheet_name',btrim(p_verified_app_late->>'sheet_name'),
          'row_number',(p_verified_app_late->>'row_number')::int,
          'time_in',v_attested_time,'verified_by',auth.uid())) end);
  return v_impact;
end $$;

-- Read-only preview. The write function below repeats all checks under the
-- existing employee/date locks; a preview never constitutes authorization.
create function public.suspension_stored_app_late_preview(p_id uuid,p_date date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_base jsonb; v_snapshot jsonb; v_employee public.employees%rowtype;
  v_seconds integer; v_effect_id bigint;
begin
  -- The 083 preview enforces HR scope, an effective date and one live effect.
  v_base:=public.suspension_verified_app_late_preview(p_id,p_date);
  select emp.* into v_employee from public.suspensions s
    join public.employees emp on emp.id=s.employee_id and emp.workspace='APP'
      and emp.hr_scope='ITC' and not emp.is_deleted
    where s.id=p_id and s.workspace='APP' and s.hr_scope='ITC' and not s.is_deleted;
  if v_employee.id is null then raise exception 'Employee outside authorized scope'; end if;
  select fx.id,fx.original_row into v_effect_id,v_snapshot from public.suspension_effects fx
    join public.suspension_dates sd on sd.id=fx.suspension_date_id
    where sd.suspension_id=p_id and sd.work_date=p_date and sd.state='effective'
      and fx.employee_id=v_employee.id and fx.reconciled_at is null
      and fx.table_name='late_records' and fx.effect_kind='prevented'
      and fx.source_file_id=v_base->>'source_file_id';
  if v_snapshot is null or v_snapshot->>'workspace' is distinct from 'APP'
    or v_snapshot->>'work_date' is distinct from p_date::text
    or v_snapshot->>'source_file_id' is distinct from v_base->>'source_file_id'
    or v_snapshot->>'source_file_name' is distinct from v_base->>'source_file_name'
    or coalesce(v_snapshot->>'is_deleted','false')<>'false'
    or (v_snapshot->>'employee_id' is distinct from v_employee.id::text
      and not (v_snapshot->>'employee_id' is null and
        public.suspension_legacy_name_matches(v_employee.id,'APP',v_snapshot->>'employee_name')))
    or coalesce(v_snapshot->>'minutes_late','') !~ '^[0-9]{1,5}$'
    or coalesce(v_snapshot->>'seconds_late','') !~ '^[0-9]{1,2}$'
    or coalesce(v_snapshot->>'total_seconds_late','') !~ '^[0-9]{1,7}$'
  then raise exception 'Stored APP Late evidence incomplete on %; manual HR verification required',p_date; end if;
  if coalesce(btrim(v_snapshot->>'time_in'),'') !~*
    '^(([01]?[0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]|(0?[1-9]|1[0-2]):[0-5][0-9]:[0-5][0-9] +(AM|PM))$'
  then raise exception 'Stored APP Time In is invalid or ambiguous on %; manual HR verification required',p_date; end if;
  v_seconds:=(v_snapshot->>'total_seconds_late')::integer;
  if v_seconds<=0 or (v_snapshot->>'seconds_late')::integer>=60
    or v_seconds<>(v_snapshot->>'minutes_late')::integer*60
      +(v_snapshot->>'seconds_late')::integer
  then raise exception 'Stored APP Late duration conflicts on %; manual HR verification required',p_date; end if;
  -- Do not offer automatic recovery if any deleted-upload effect differs from
  -- the live snapshot. The locked write path repeats this consistency check.
  if exists(select 1 from public.suspension_effects older
    left join public.uploaded_files deleted on deleted.id::text=older.source_file_id
      and deleted.workspace='APP'
    join public.suspension_dates day_row on day_row.id=older.suspension_date_id
    where day_row.suspension_id=p_id and day_row.work_date=p_date
      and older.reconciled_at is null and older.id<>v_effect_id
      and (older.table_name<>'late_records' or older.effect_kind<>'prevented'
        or deleted.id is null or not deleted.is_deleted
        or older.original_row->>'workspace' is distinct from 'APP'
        or older.original_row->>'work_date' is distinct from p_date::text
        or older.original_row->>'source_file_id' is distinct from older.source_file_id
        or older.original_row->>'source_file_name' is distinct from deleted.file_name
        or coalesce(older.original_row->>'is_deleted','false')<>'false'
        or older.original_row->>'time_in' is distinct from v_snapshot->>'time_in'
        or older.original_row->>'minutes_late' is distinct from v_snapshot->>'minutes_late'
        or older.original_row->>'seconds_late' is distinct from v_snapshot->>'seconds_late'
        or older.original_row->>'total_seconds_late' is distinct from v_snapshot->>'total_seconds_late'
        or (older.original_row->>'employee_id' is distinct from v_employee.id::text
          and not (older.original_row->>'employee_id' is null and
            public.suspension_legacy_name_matches(v_employee.id,'APP',older.original_row->>'employee_name')))))
  then raise exception 'Deleted APP upload effects conflict on %; manual HR verification required',p_date; end if;
  return v_base || jsonb_build_object('employee_name',v_employee.full_name,
    'record_type','Late Record','time_in',to_char((btrim(v_snapshot->>'time_in'))::time,'HH24:MI:SS'),
    'late_seconds',v_seconds);
end $$;

create function public.delete_suspension_stored_app_late(p_id uuid,p_reason text,
  p_confirm_impact boolean,p_expected_impact jsonb,p_verified_app_late jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare s public.suspensions%rowtype; v_dates date[]; v_impact jsonb;
begin
  perform public.suspension_require_hr();
  if nullif(btrim(p_reason),'') is null or length(p_reason)>4000
    or not coalesce(p_confirm_impact,false) or p_expected_impact is null
    or p_verified_app_late is null
    or p_verified_app_late->>'evidence_mode' is distinct from 'stored_snapshot'
  then raise exception 'Deletion reason, preview and stored APP evidence required'; end if;
  select * into s from public.suspensions where id=p_id and workspace='APP' and hr_scope='ITC'
    and workspace=public.attendance_workspace() and hr_scope=public.attendance_hr_scope()
    and not is_deleted;
  if s.id is null then raise exception 'APP Suspension deletion denied'; end if;
  select coalesce(array_agg(work_date order by work_date),'{}'::date[]) into v_dates
    from public.suspension_dates where suspension_id=p_id and state='effective';
  if cardinality(v_dates)<>1 then
    raise exception 'Stored APP recovery requires one effective date'; end if;
  v_impact:=public.correct_suspension_dates(p_id,v_dates,p_reason,true,p_expected_impact,p_verified_app_late);
  select * into s from public.suspensions where id=p_id and workspace='APP' and hr_scope='ITC'
    and workspace=public.attendance_workspace() and hr_scope=public.attendance_hr_scope()
    and not is_deleted for update;
  if s.id is null or exists(select 1 from public.suspension_dates
    where suspension_id=p_id and state='effective')
  then raise exception 'Suspension changed during deletion'; end if;
  update public.suspensions set is_deleted=true,deleted_by=auth.uid(),deleted_at=now(),
    deleted_effective_dates=v_dates,updated_by=auth.uid(),updated_at=now() where id=p_id;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values('APP',auth.uid(),'suspension',p_id::text,'soft_delete',
      jsonb_build_object('hr_scope','ITC','dates',v_dates,'reason',btrim(p_reason),
        'impact',v_impact,'verified_app_late',jsonb_build_object(
          'evidence_mode','stored_snapshot',
          'date',p_verified_app_late->>'date',
          'source_file_id',p_verified_app_late->>'source_file_id',
          'time_in',p_verified_app_late->>'time_in','verified_by',auth.uid())));
end $$;

-- Keep the original Excel-attested RPC exclusive to actual Excel verification.
create or replace function public.delete_suspension_verified_app_late(p_id uuid,p_reason text,
  p_confirm_impact boolean,p_expected_impact jsonb,p_verified_app_late jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare s public.suspensions%rowtype; v_dates date[]; v_impact jsonb;
begin
  perform public.suspension_require_hr();
  if nullif(btrim(p_reason),'') is null or length(p_reason)>4000
    or not coalesce(p_confirm_impact,false) or p_expected_impact is null
    or p_verified_app_late is null
    or p_verified_app_late ? 'evidence_mode'
  then raise exception 'Deletion reason, preview and verified APP evidence required'; end if;
  select * into s from public.suspensions where id=p_id and workspace='APP' and hr_scope='ITC'
    and workspace=public.attendance_workspace() and hr_scope=public.attendance_hr_scope()
    and not is_deleted;
  if s.id is null then raise exception 'APP Suspension deletion denied'; end if;
  select coalesce(array_agg(work_date order by work_date),'{}'::date[]) into v_dates
    from public.suspension_dates where suspension_id=p_id and state='effective';
  if cardinality(v_dates)<>1 then
    raise exception 'Verified APP recovery requires one effective date'; end if;
  v_impact:=public.correct_suspension_dates(p_id,v_dates,p_reason,true,p_expected_impact,p_verified_app_late);
  select * into s from public.suspensions where id=p_id and workspace='APP' and hr_scope='ITC'
    and workspace=public.attendance_workspace() and hr_scope=public.attendance_hr_scope()
    and not is_deleted for update;
  if s.id is null or exists(select 1 from public.suspension_dates
    where suspension_id=p_id and state='effective')
  then raise exception 'Suspension changed during deletion'; end if;
  update public.suspensions set is_deleted=true,deleted_by=auth.uid(),deleted_at=now(),
    deleted_effective_dates=v_dates,updated_by=auth.uid(),updated_at=now() where id=p_id;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values('APP',auth.uid(),'suspension',p_id::text,'soft_delete',
      jsonb_build_object('hr_scope','ITC','dates',v_dates,'reason',btrim(p_reason),
        'impact',v_impact,'verified_app_late',jsonb_build_object(
          'date',p_verified_app_late->>'date',
          'source_file_id',p_verified_app_late->>'source_file_id',
          'sheet_name',btrim(p_verified_app_late->>'sheet_name'),
          'row_number',p_verified_app_late->>'row_number',
          'time_in',p_verified_app_late->>'time_in','verified_by',auth.uid())));
end $$;


revoke all on function public.suspension_stored_app_late_preview(uuid,date),
  public.delete_suspension_stored_app_late(uuid,text,boolean,jsonb,jsonb)
  from public,anon;
grant execute on function public.suspension_stored_app_late_preview(uuid,date),
  public.delete_suspension_stored_app_late(uuid,text,boolean,jsonb,jsonb)
  to authenticated;

commit;
