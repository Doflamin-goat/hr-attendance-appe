import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const migration = read("supabase/migrations/073_restore_cancelled_service.sql");
const page = read("src/pages/Service.tsx");
const service = read("src/services/serviceService.ts");

test("restore RPC is scoped to authenticated HR and an active cancelled Service", () => {
  assert.match(migration, /perform public\.service_require_hr\(p_workspace\)/);
  assert.match(migration, /where id=p_id and workspace=p_workspace and not is_deleted for update/);
  assert.match(migration, /service_row\.status <> 'cancelled'/);
  assert.match(migration, /p_status not in \('in_service','completed'\)/);
  assert.match(migration, /service_validate_employees\(p_workspace,assigned_ids\)/);
  assert.match(migration, /p_workspace='WAIS'[\s\S]*?service_validate_overlap/);
  assert.match(migration, /revoke all on function public\.restore_cancelled_service_event\(uuid,text,text\) from public,anon,authenticated/);
  assert.match(migration, /grant execute on function public\.restore_cancelled_service_event\(uuid,text,text\) to authenticated/);
});

test("restore changes only status and audit metadata, retaining assignments and Paid Rest decisions", () => {
  assert.match(migration, /update public\.service_events set status=p_status,updated_by=auth\.uid\(\),updated_at=now\(\) where id=p_id/);
  assert.match(migration, /'service_event',p_id::text,'restore'/);
  assert.match(migration, /'from_status','cancelled','to_status',p_status/);
  assert.doesNotMatch(migration, /delete from public\.service_event_employees|insert into public\.service_event_employees|update public\.paid_rest_records/i);
  assert.match(migration, /^begin;/m);
  assert.match(migration, /commit;\s*$/);
});

test("existing APP and WAIS status triggers provide attendance reconciliation", () => {
  const itc = read("supabase/migrations/052_fix_itc_service_time_cast_and_lookup.sql");
  const wais = read("supabase/migrations/059_wais_service_generated_attendance_reconciliation.sql");
  assert.match(itc, /after insert or update of service_start,service_end,status,is_deleted on public\.service_events/);
  assert.match(itc, /perform public\.reconcile_itc_service_attendance\(new\.id\)/);
  assert.match(wais, /constraint trigger trg_main_service_final_event after insert or update on public\.service_events/);
  assert.match(wais, /perform public\.reconcile_main_service_attendance\(event_id,true\)/);
});

test("cancelled result rows offer Restore and Delete; restore modal requires a target status", () => {
  assert.match(page, /event\.status === "cancelled" && <Button[^\n]+>Restore<\/Button>/);
  assert.match(page, /\(canManage \|\| \(canAdminEditAuthorization && event\.workspace === "APP"\)\)[^\n]+>Edit<\/Button>/);
  assert.match(page, /canManage && event\.status !== "cancelled"[^\n]+>Cancel<\/Button>/);
  assert.match(page, /title="Restore Service"/);
  assert.match(page, /<option value="in_service">In Service<\/option><option value="completed">Completed<\/option>/);
  assert.match(page, /if \(!restoreChoice\)/);
  assert.match(page, /latest\.find\(item => item\.id === record\.id\)/);
  assert.match(page, /setEvents\(latest\)/);
  assert.match(page, /restoreCancelledServiceEvent\(restoreTarget\.id, workspace, restoreChoice\)/);
  assert.match(service, /rpc\("restore_cancelled_service_event", \{ p_id: id, p_workspace: workspace, p_status: status \}\)/);
  assert.doesNotMatch(page, /renderServiceRows\(recordEvents\)/);
});
