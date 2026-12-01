-- Forward-only security correction for applied migration 078. Manual review and execution only.
begin;

-- Keep write access closed while replacing both SECURITY DEFINER functions.
revoke all on function public.save_calendar_event(uuid,text,text,date,date,boolean,time,time,text,text,text,text,text,text,uuid[]) from public,anon,authenticated;
revoke all on function public.delete_calendar_event(uuid) from public,anon,authenticated;

-- Historical interview details remain stored for audit, but are hidden from ordinary reads.
alter policy calendar_events_scoped_read on public.calendar_events
  using (auth.uid() is not null and public.attendance_role() in ('HR','Admin')
    and workspace=public.attendance_workspace() and hr_scope=public.attendance_hr_scope()
    and not is_deleted);

create or replace function public.save_calendar_event(
  p_id uuid, p_title text, p_category text, p_start_date date, p_end_date date,
  p_all_day boolean, p_start_time time, p_end_time time, p_location text,
  p_notes text, p_applicant_name text, p_position_applied text,
  p_participant_mode text, p_participant_value text, p_employee_ids uuid[]
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_workspace text; v_scope text; v_id uuid; v_owner uuid; v_count integer; v_ids uuid[]; v_role text;
begin
  v_workspace:=public.attendance_workspace(); v_scope:=public.attendance_hr_scope();
  v_role:=public.attendance_role();
  if auth.uid() is null or v_role is null or v_workspace is null or v_scope is null
    or v_role not in ('HR','Admin')
    or not coalesce(((v_workspace='APP' and v_scope='ITC') or (v_workspace='WAIS' and v_scope='MAIN')), false) then
    raise exception 'Calendar access denied';
  end if;
  if nullif(btrim(p_title),'') is null or length(btrim(p_title))>200
    or p_category not in ('Meeting','Interview','Company Event','Training','Holiday','Others')
    or p_start_date is null or p_end_date is null or p_end_date<p_start_date
    or (p_all_day and (p_start_time is not null or p_end_time is not null))
    or (not p_all_day and (p_start_time is null or p_end_time is null or (p_start_date=p_end_date and p_end_time<=p_start_time)))
    or p_participant_mode not in ('selected','all','department','company','none')
    or length(coalesce(p_location,''))>300 or length(coalesce(p_notes,''))>4000
    or length(coalesce(p_applicant_name,''))>200 or length(coalesce(p_position_applied,''))>200 then
    raise exception 'Invalid Calendar event';
  end if;
  if p_category<>'Interview' and (nullif(btrim(coalesce(p_applicant_name,'')),'') is not null or nullif(btrim(coalesce(p_position_applied,'')),'') is not null) then
    raise exception 'Applicant fields require Interview';
  end if;
  if p_participant_mode in ('department','company') and nullif(btrim(coalesce(p_participant_value,'')),'') is null then
    raise exception 'Choose a participant group';
  end if;
  if p_participant_mode not in ('department','company') and nullif(btrim(coalesce(p_participant_value,'')),'') is not null then
    raise exception 'Unexpected participant group';
  end if;
  if p_participant_mode<>'selected' and cardinality(coalesce(p_employee_ids,array[]::uuid[]))>0 then
    raise exception 'Unexpected selected employees';
  end if;
  select coalesce(array_agg(distinct e.id),array[]::uuid[]) into v_ids from public.employees e
   where e.workspace=v_workspace and e.hr_scope=v_scope and not e.is_deleted and e.employment_status='active'
     and (p_participant_mode='all'
       or (p_participant_mode='department' and e.department=p_participant_value)
       or (p_participant_mode='company' and e.employer=p_participant_value)
       or (p_participant_mode='selected' and e.id=any(coalesce(p_employee_ids,array[]::uuid[]))));
  if p_participant_mode='selected' then
    select count(distinct x) into v_count from unnest(coalesce(p_employee_ids,array[]::uuid[])) x;
    if v_count<>cardinality(v_ids) then raise exception 'Participant outside authorized scope'; end if;
  elsif p_participant_mode in ('department','company') and cardinality(v_ids)=0 then
    raise exception 'No authorized employees in that group';
  end if;
  if p_id is null then
    insert into public.calendar_events(workspace,hr_scope,title,category,start_date,end_date,all_day,start_time,end_time,location,notes,applicant_name,position_applied,participant_mode,participant_value,created_by,updated_by)
    values(v_workspace,v_scope,btrim(p_title),p_category,p_start_date,p_end_date,p_all_day,p_start_time,p_end_time,nullif(btrim(p_location),''),nullif(btrim(p_notes),''),case when p_category='Interview' then nullif(btrim(p_applicant_name),'') end,case when p_category='Interview' then nullif(btrim(p_position_applied),'') end,p_participant_mode,p_participant_value,auth.uid(),auth.uid()) returning id into v_id;
  else
    select created_by into v_owner from public.calendar_events where id=p_id and workspace=v_workspace and hr_scope=v_scope and not is_deleted for update;
    if not found or (v_role='Admin' and v_owner is distinct from auth.uid()) then raise exception 'Calendar edit denied'; end if;
    update public.calendar_events set title=btrim(p_title),category=p_category,start_date=p_start_date,end_date=p_end_date,all_day=p_all_day,start_time=p_start_time,end_time=p_end_time,location=nullif(btrim(p_location),''),notes=nullif(btrim(p_notes),''),applicant_name=case when p_category='Interview' then nullif(btrim(p_applicant_name),'') end,position_applied=case when p_category='Interview' then nullif(btrim(p_position_applied),'') end,participant_mode=p_participant_mode,participant_value=p_participant_value,updated_by=auth.uid(),updated_at=now() where id=p_id;
    v_id:=p_id;
    delete from public.calendar_event_participants where event_id=v_id;
  end if;
  insert into public.calendar_event_participants(event_id,employee_id) select v_id,unnest(v_ids);
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(v_workspace,auth.uid(),'calendar_event',v_id::text,case when p_id is null then 'create' else 'update' end,jsonb_build_object('category',p_category,'start_date',p_start_date,'end_date',p_end_date,'participant_mode',p_participant_mode));
  return v_id;
end $$;

create or replace function public.delete_calendar_event(p_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare v_workspace text; v_scope text; v_owner uuid; v_role text;
begin
  v_workspace:=public.attendance_workspace(); v_scope:=public.attendance_hr_scope();
  v_role:=public.attendance_role();
  if auth.uid() is null or v_role is null or v_workspace is null or v_scope is null
    or v_role not in ('HR','Admin')
    or not coalesce(((v_workspace='APP' and v_scope='ITC') or (v_workspace='WAIS' and v_scope='MAIN')), false) then raise exception 'Calendar access denied'; end if;
  select created_by into v_owner from public.calendar_events where id=p_id and workspace=v_workspace and hr_scope=v_scope and not is_deleted for update;
  if not found or (v_role='Admin' and v_owner is distinct from auth.uid()) then raise exception 'Calendar delete denied'; end if;
  update public.calendar_events set is_deleted=true,deleted_at=now(),deleted_by=auth.uid(),updated_by=auth.uid(),updated_at=now() where id=p_id;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(v_workspace,auth.uid(),'calendar_event',p_id::text,'delete',jsonb_build_object('soft_delete',true));
end $$;

-- Restore authenticated execution only after both corrected definitions exist.
grant execute on function public.save_calendar_event(uuid,text,text,date,date,boolean,time,time,text,text,text,text,text,text,uuid[]) to authenticated;
grant execute on function public.delete_calendar_event(uuid) to authenticated;
commit;
