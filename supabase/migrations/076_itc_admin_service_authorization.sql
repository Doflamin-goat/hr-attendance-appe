begin;

-- Keep Paid Rest's deferred source hook from reconciling attendance when only
-- Service authorization metadata changes. All other source changes retain the
-- existing reconciliation path from migration 069.
create or replace function public.paid_rest_source_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare p record; changed jsonb; prior jsonb;
begin
  if tg_table_name='service_events' and tg_op='UPDATE'
     and (to_jsonb(old) - 'requested_by' - 'authorized_by' - 'approved_by' - 'updated_by' - 'updated_at')
       = (to_jsonb(new) - 'requested_by' - 'authorized_by' - 'approved_by' - 'updated_by' - 'updated_at') then
    return null;
  end if;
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

create function public.update_itc_service_authorization(
  p_id uuid, p_requested_by text, p_authorized_by text, p_approved_by text
)
returns void language plpgsql security definer set search_path='' as $$
declare event_row public.service_events%rowtype;
begin
  if auth.uid() is null
     or public.attendance_role() is distinct from 'Admin'
     or public.attendance_workspace() is distinct from 'APP'
     or public.attendance_hr_scope() is distinct from 'ITC' then
    raise exception 'ITC Admin access required';
  end if;

  select * into event_row from public.service_events
   where id=p_id and workspace='APP' and not is_deleted for update;
  if not found then raise exception 'APP Service record not found'; end if;

  update public.service_events
     set requested_by=nullif(btrim(p_requested_by),''),
         authorized_by=nullif(btrim(p_authorized_by),''),
         approved_by=nullif(btrim(p_approved_by),''),
         updated_by=auth.uid(), updated_at=now()
   where id=event_row.id;

  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
  values('APP',auth.uid(),'service_event',event_row.id::text,'update',
         jsonb_build_object('service_ref',event_row.service_ref,
                            'authorization_only',true,
                            'requested_by',nullif(btrim(p_requested_by),''),
                            'authorized_by',nullif(btrim(p_authorized_by),''),
                            'approved_by',nullif(btrim(p_approved_by),'')));
end $$;

revoke all on function public.update_itc_service_authorization(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.update_itc_service_authorization(uuid,text,text,text) to authenticated;

commit;
