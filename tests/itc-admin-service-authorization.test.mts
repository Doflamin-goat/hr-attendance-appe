import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(new URL("../supabase/migrations/076_itc_admin_service_authorization.sql", import.meta.url), "utf8");
const page = readFileSync(new URL("../src/pages/Service.tsx", import.meta.url), "utf8");
const service = readFileSync(new URL("../src/services/serviceService.ts", import.meta.url), "utf8");

test("Admin authorization RPC is scoped to APP/ITC and updates only names and audit metadata", () => {
  const rpc = migration.split("create function public.update_itc_service_authorization(")[1]?.split("end $$;")[0] ?? "";
  assert.match(rpc, /auth\.uid\(\) is null/);
  assert.match(rpc, /attendance_role\(\) is distinct from 'Admin'/);
  assert.match(rpc, /attendance_workspace\(\) is distinct from 'APP'/);
  assert.match(rpc, /attendance_hr_scope\(\) is distinct from 'ITC'/);
  assert.match(rpc, /where id=p_id and workspace='APP' and not is_deleted for update/);
  const assignments = rpc.match(/update public\.service_events\s+set ([\s\S]*?)\s+where id=event_row\.id/)?.[1] ?? "";
  assert.match(assignments, /requested_by=/);
  assert.match(assignments, /authorized_by=/);
  assert.match(assignments, /approved_by=/);
  for (const forbidden of ["status=", "service_start=", "service_end=", "is_deleted=", "employee_ids="]) assert.doesNotMatch(assignments, new RegExp(forbidden));
  assert.match(rpc, /insert into public\.audit_logs/);
  assert.match(migration, /revoke all on function public\.update_itc_service_authorization\(uuid,text,text,text\) from public,anon,authenticated/);
  assert.match(migration, /grant execute on function public\.update_itc_service_authorization\(uuid,text,text,text\) to authenticated/);
});

test("Authorization-only changes do not invoke Paid Rest reconciliation", () => {
  assert.match(migration, /to_jsonb\(old\).*'requested_by'.*'updated_at'/);
  assert.match(migration, /to_jsonb\(new\).*'requested_by'.*'updated_at'/);
  assert.match(migration, /return null;[\s\S]*?reconcile_paid_rest_day/);
});

test("Admin uses the restricted RPC while HR retains the full update path", () => {
  assert.match(page, /role === "Admin" && adminWorkspaces\.includes\("APP"\)/);
  assert.match(page, /adminAuthorizationOnly = canAdminEditAuthorization && editing\?\.workspace === "APP"/);
  assert.match(page, /event\.workspace === "APP"/);
  assert.match(page, /adminAuthorizationOnly && editing\) await updateItcServiceAuthorization/);
  assert.match(page, /else if \(editing\) await updateServiceEvent/);
  assert.match(page, /canManage && event\.status !== "cancelled"/);
  assert.match(page, /canManage && event\.status === "cancelled"/);
  assert.match(page, /canManage && <Button size="sm" variant="danger"/);
  assert.match(page, /disabled=\{adminAuthorizationOnly\} value=\{form\.serviceRef\}/);
  assert.match(page, /<Select label="Status" disabled=\{adminAuthorizationOnly\}/);
  assert.match(page, /<input type="checkbox" disabled=\{adminAuthorizationOnly\}/);
  assert.match(service, /rpc\("update_itc_service_authorization"/);
});
