-- Store Service authorization names. Forward-only; do not apply automatically.
-- On update, omitted/NULL name parameters preserve the stored value. Send an
-- empty or whitespace-only string to clear a name explicitly.
begin;

alter table public.service_events
  add column if not exists requested_by text,
  add column if not exists authorized_by text,
  add column if not exists approved_by text;

-- Remove the exact prior signatures so PostgREST resolves one RPC per name.
drop function if exists public.create_service_event(text,text,timestamptz,timestamptz,uuid[],text,text,text,text,text);
drop function if exists public.update_service_event(uuid,text,text,timestamptz,timestamptz,uuid[],text,text,text,text,text);

create or replace function public.create_service_event(
  p_service_ref text,p_workspace text,p_service_start timestamptz,p_service_end timestamptz,
  p_employee_ids uuid[],p_client text default null,p_location text default null,
  p_purpose text default null,p_remarks text default null,p_status text default 'in_service',
  p_requested_by text default null,p_authorized_by text default null,p_approved_by text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare event_id uuid; employee_id uuid; ref text:=nullif(btrim(p_service_ref),'');
begin
  perform public.service_require_hr(p_workspace);
  if p_service_start is null or p_status not in ('in_service','completed','cancelled') or (p_status='completed' and p_service_end is null) then raise exception 'Valid service details required'; end if;
  perform public.service_validate_employees(p_workspace,p_employee_ids); perform public.service_validate_overlap(null,p_employee_ids,p_service_start,p_service_end);
  if ref is null then ref:=public.service_reference(p_workspace,to_char(p_service_start at time zone 'Asia/Manila','YYYY')); end if;
  insert into public.service_events(service_ref,workspace,service_start,service_end,client,location,purpose,remarks,requested_by,authorized_by,approved_by,status,created_by,updated_by) values(ref,p_workspace,p_service_start,p_service_end,nullif(btrim(p_client),''),nullif(btrim(p_location),''),nullif(btrim(p_purpose),''),nullif(btrim(p_remarks),''),nullif(btrim(p_requested_by),''),nullif(btrim(p_authorized_by),''),nullif(btrim(p_approved_by),''),p_status,auth.uid(),auth.uid()) returning id into event_id;
  foreach employee_id in array p_employee_ids loop insert into public.service_event_employees(service_event_id,employee_id,workspace) values(event_id,employee_id,p_workspace); end loop;
  if p_workspace='WAIS' then perform public.reconcile_main_service_attendance(event_id,true); end if;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload) values(p_workspace,auth.uid(),'service_event',event_id::text,'create',jsonb_build_object('service_ref',ref,'status',p_status,'service_start',p_service_start,'service_end',p_service_end,'employee_ids',p_employee_ids)); return event_id;
end $$;

create or replace function public.update_service_event(
  p_id uuid,
  p_service_ref text,
  p_workspace text,
  p_service_start timestamptz,
  p_service_end timestamptz,
  p_employee_ids uuid[],
  p_client text default null,
  p_location text default null,
  p_purpose text default null,
  p_remarks text default null,
  p_status text default 'in_service',
  p_requested_by text default null,
  p_authorized_by text default null,
  p_approved_by text default null
)
returns void
language plpgsql
security definer
set search_path=''
as $$
declare
  old_event public.service_events%rowtype;
  ref text;
  previous_itc_guard text;
begin
  perform public.service_require_hr(p_workspace);
  select * into old_event
    from public.service_events
   where id=p_id and workspace=p_workspace and not is_deleted
   for update;
  if old_event.id is null then raise exception 'Service record not found'; end if;
  if p_service_start is null
     or p_status not in ('in_service','completed','cancelled')
     or (p_status='completed' and p_service_end is null) then
    raise exception 'Valid service details required';
  end if;

  perform public.service_validate_employees(p_workspace,p_employee_ids);
  if p_workspace='WAIS' then
    perform public.service_validate_overlap(p_id,p_employee_ids,p_service_start,p_service_end);
  end if;
  ref:=coalesce(nullif(btrim(p_service_ref),''),old_event.service_ref);

  if p_workspace='WAIS' then
    perform set_config('watts.service_reconcile','1',true);
    perform public.reconcile_main_service_attendance(p_id,false);
  else
    previous_itc_guard:=current_setting('watts.itc_service_reconcile',true);
    perform set_config('watts.itc_service_reconcile','1',true);
  end if;

  update public.service_events
     set service_ref=ref,
         service_start=p_service_start,
         service_end=p_service_end,
         client=nullif(btrim(p_client),''),
         location=nullif(btrim(p_location),''),
         purpose=nullif(btrim(p_purpose),''),
         remarks=nullif(btrim(p_remarks),''),
         requested_by=case when p_requested_by is null then old_event.requested_by else nullif(btrim(p_requested_by),'') end,
         authorized_by=case when p_authorized_by is null then old_event.authorized_by else nullif(btrim(p_authorized_by),'') end,
         approved_by=case when p_approved_by is null then old_event.approved_by else nullif(btrim(p_approved_by),'') end,
         status=p_status,
         updated_by=auth.uid(),
         updated_at=now()
   where id=p_id;

  delete from public.service_event_employees where service_event_id=p_id;
  insert into public.service_event_employees(service_event_id,employee_id,workspace)
  select p_id,id,p_workspace
    from public.employees
   where id=any(p_employee_ids);

  if p_workspace='WAIS' then
    perform public.reconcile_main_service_attendance(p_id,true);
  else
    -- Direct calls are not suppressed by the trigger guard. Run against the
    -- final Service and membership state, then restore the caller's guard.
    perform public.reconcile_itc_service_attendance(p_id);
    perform set_config('watts.itc_service_reconcile',coalesce(previous_itc_guard,''),true);
  end if;

  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
  values(p_workspace,auth.uid(),'service_event',p_id::text,'update',
         jsonb_build_object('service_ref',ref,'status',p_status,
                            'service_start',p_service_start,'service_end',p_service_end,
                            'employee_ids',p_employee_ids));
end;
$$;
revoke all on function public.create_service_event(text,text,timestamptz,timestamptz,uuid[],text,text,text,text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.update_service_event(uuid,text,text,timestamptz,timestamptz,uuid[],text,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.create_service_event(text,text,timestamptz,timestamptz,uuid[],text,text,text,text,text,text,text,text) to authenticated;
grant execute on function public.update_service_event(uuid,text,text,timestamptz,timestamptz,uuid[],text,text,text,text,text,text,text,text) to authenticated;

commit;