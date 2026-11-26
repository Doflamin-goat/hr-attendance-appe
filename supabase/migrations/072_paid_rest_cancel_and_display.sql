-- Group cancellation preserves the existing per-employee reconciliation and audit.
-- Internal status remains 'revoked'; HR-facing terminology is 'Cancelled'.
begin;

create function public.cancel_paid_rest_group(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  target public.paid_rest_records%rowtype;
  member record;
begin
  select * into target from public.paid_rest_records where id=p_id;
  perform public.paid_rest_require_hr(target.workspace);
  if target.id is null or target.status is distinct from 'active' then
    raise exception 'Active Paid Rest group required';
  end if;

  -- Match the lock order of update_paid_rest_record: Service, then employees.
  perform 1 from public.service_events s where s.id=target.service_event_id
    and s.workspace=target.workspace for update;
  if not found then raise exception 'Service record unavailable'; end if;
  for member in
    select r.id from public.paid_rest_records r
      where r.workspace=target.workspace and r.service_event_id=target.service_event_id
        and r.rest_date=target.rest_date and r.status='active'
      order by r.employee_id
  loop
    perform public.revoke_paid_rest_record(member.id);
  end loop;
end $$;

revoke all on function public.cancel_paid_rest_group(uuid) from public, anon, authenticated;
grant execute on function public.cancel_paid_rest_group(uuid) to authenticated;

commit;
