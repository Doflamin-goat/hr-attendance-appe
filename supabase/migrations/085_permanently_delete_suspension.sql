-- Forward-only draft for manual review. Do not apply automatically.
-- Keep reconciled attendance intact; retain confidential reconciliation evidence
-- in the existing HR-scoped audit log before removing Suspension-owned rows.
begin;

create function public.permanently_delete_suspension(p_id uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare
  s public.suspensions%rowtype;
  v_reason text;
  v_dates jsonb;
  v_effects jsonb;
  v_deleted integer;
begin
  perform public.suspension_require_hr();
  if p_id is null or length(p_reason)>4000 then
    raise exception 'Invalid Suspension deletion request';
  end if;
  v_reason:=coalesce(nullif(btrim(p_reason),''),'No reason provided');

  select * into s from public.suspensions
    where id=p_id and is_deleted
      and workspace=public.attendance_workspace()
      and hr_scope=public.attendance_hr_scope()
    for update;
  if s.id is null then raise exception 'Deleted Suspension unavailable in this HR scope'; end if;

  -- An unexpected deployed CASCADE or SET NULL must never alter attendance or
  -- other records as a side effect of this operation.
  if exists (
    select 1 from pg_catalog.pg_constraint c
    where c.contype='f' and c.confdeltype in ('c','n','d')
      and c.confrelid in ('public.suspensions'::regclass,
        'public.suspension_dates'::regclass,'public.suspension_effects'::regclass)
  ) then raise exception 'Suspension dependency requires manual review'; end if;

  perform 1 from public.suspension_dates d where d.suspension_id=p_id for update;
  perform 1 from public.suspension_effects fx
    join public.suspension_dates d on d.id=fx.suspension_date_id
    where d.suspension_id=p_id for update of fx;
  if exists (select 1 from public.suspension_dates d
      where d.suspension_id=p_id and d.state='effective')
    or exists (select 1 from public.suspension_effects fx
      join public.suspension_dates d on d.id=fx.suspension_date_id
      where d.suspension_id=p_id and fx.reconciled_at is null)
  then raise exception 'Suspension attendance reconciliation is incomplete'; end if;
  -- Check deleted MAIN rows as well: correction intentionally leaves their
  -- confidential provenance untouched, so they may still hold a date FK.
  if exists (select 1 from public.main_daily_attendance m
    join public.suspension_dates d on d.id=m.suspension_date_id
    where d.suspension_id=p_id)
  then raise exception 'Suspension date is still referenced by attendance'; end if;

  select coalesce(jsonb_agg(to_jsonb(d) order by d.work_date,d.id),'[]'::jsonb)
    into v_dates from public.suspension_dates d where d.suspension_id=p_id;
  select coalesce(jsonb_agg(to_jsonb(fx) order by fx.id),'[]'::jsonb)
    into v_effects from public.suspension_effects fx
    join public.suspension_dates d on d.id=fx.suspension_date_id
    where d.suspension_id=p_id;

  insert into public.audit_logs(workspace,actor_id,entity,entity_id,action,payload)
    values(s.workspace,auth.uid(),'suspension',p_id::text,'permanent_delete',
      jsonb_build_object('hr_scope',s.hr_scope,'employee_id',s.employee_id,
        'reason',v_reason,'suspension',to_jsonb(s),
        'dates',v_dates,'reconciled_effects',v_effects));

  delete from public.suspension_effects fx using public.suspension_dates d
    where fx.suspension_date_id=d.id and d.suspension_id=p_id;
  delete from public.suspension_dates where suspension_id=p_id;
  delete from public.suspensions where id=p_id and is_deleted
    and workspace=s.workspace and hr_scope=s.hr_scope;
  get diagnostics v_deleted=row_count;
  if v_deleted<>1 then raise exception 'Suspension changed during deletion'; end if;
end $$;

revoke all on function public.permanently_delete_suspension(uuid,text)
  from public,anon,authenticated;
grant execute on function public.permanently_delete_suspension(uuid,text)
  to authenticated;

commit;
