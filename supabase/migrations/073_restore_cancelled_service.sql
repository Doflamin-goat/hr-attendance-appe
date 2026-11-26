-- Restore an existing cancelled Service without rewriting its dates, details, or assignments.
-- Existing APP and WAIS Service triggers perform the same attendance reconciliation as a status change.
begin;

create function public.restore_cancelled_service_event(p_id uuid, p_workspace text, p_status text)
returns void
language plpgsql
security definer
set search_path=''
as $$
declare
  service_row public.service_events%rowtype;
  assigned_ids uuid[];
begin
  perform public.service_require_hr(p_workspace);
  if p_workspace not in ('APP','WAIS') or p_workspace is null then
    raise exception 'Valid Service workspace required';
  end if;
  if p_status is null or p_status not in ('in_service','completed') then
    raise exception 'Choose In Service or Completed to restore this Service';
  end if;

  select * into service_row from public.service_events
   where id=p_id and workspace=p_workspace and not is_deleted for update;
  if service_row.id is null then raise exception 'Service record not found in this workspace'; end if;
  if service_row.status <> 'cancelled' then raise exception 'Only a cancelled Service can be restored'; end if;
  if p_status='completed' and service_row.service_end is null then
    raise exception 'A Service end time is required before restoring as Completed';
  end if;

  select coalesce(array_agg(employee_id order by employee_id),array[]::uuid[]) into assigned_ids
    from public.service_event_employees where service_event_id=p_id and workspace=p_workspace;
  perform public.service_validate_employees(p_workspace,assigned_ids);
  if p_workspace='WAIS' then
    perform public.service_validate_overlap(p_id,assigned_ids,service_row.service_start,service_row.service_end);
  end if;

  -- The status update invokes the already-installed APP/ITC and WAIS/MAIN
  -- reconciliation triggers inside this transaction. Any failure rolls back
  -- the status and audit entry together. No Paid Rest grant is created here.
  update public.service_events set status=p_status,updated_by=auth.uid(),updated_at=now() where id=p_id;
  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
  values(p_workspace,auth.uid(),'service_event',p_id::text,'restore',
    jsonb_build_object('service_ref',service_row.service_ref,'from_status','cancelled','to_status',p_status));
end;
$$;

revoke all on function public.restore_cancelled_service_event(uuid,text,text) from public,anon,authenticated;
grant execute on function public.restore_cancelled_service_event(uuid,text,text) to authenticated;

commit;
