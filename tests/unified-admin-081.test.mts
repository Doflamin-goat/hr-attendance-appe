import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(new URL("../supabase/migrations/081_unified_admin_authorization.sql", import.meta.url), "utf8");
const auth = readFileSync(new URL("../src/context/AuthContext.tsx", import.meta.url), "utf8");
const leave = readFileSync(new URL("../src/components/leave/AdminLeaveApprovals.tsx", import.meta.url), "utf8");
const service = readFileSync(new URL("../src/pages/Service.tsx", import.meta.url), "utf8");
const softDelete = readFileSync(new URL("../supabase/migrations/003_attendance_soft_delete.sql", import.meta.url), "utf8");
const pictures = readFileSync(new URL("../supabase/migrations/048_halfday_conversion_and_exemption_pictures.sql", import.meta.url), "utf8");
const suspension = readFileSync(new URL("../supabase/migrations/080_suspension_management.sql", import.meta.url), "utf8");

test("membership authority is per user and valid office pair, with existing Admin accounts retained", () => {
  assert.match(sql, /primary key\(user_id,workspace,hr_scope\)/);
  assert.match(sql, /p\.role='Admin'/);
  assert.match(sql, /m\.user_id=p\.id and m\.workspace=p_workspace and m\.hr_scope=p_scope/);
  assert.match(sql, /p\.workspace=p_workspace/);
  assert.doesNotMatch(sql, /insert into public\.admin_workspace_memberships/i);
  assert.match(auth, /admin_workspaces|admin_workspace_memberships/);
});

test("approvals authorize the locked target office and retain self-review rejection", () => {
  assert.match(sql, /target_workspace.*from public\.leave_requests/s);
  assert.match(sql, /admin_can_access_office\(target_workspace,target_scope\)/);
  assert.match(sql, /x\.submitted_by=auth\.uid\(\)/g);
  assert.match(sql, /where id=p_id and not is_deleted for update/);
  assert.match(sql, /reviewed_by=auth\.uid\(\)/);
  assert.match(sql, /updated_by=auth\.uid\(\)/);
  assert.match(leave, /target\.workspace === "WAIS"/);
});

test("ITC Service stays authorization-only and attendance data hides Suspension fields", () => {
  assert.match(sql, /admin_can_access_office\('APP','ITC'\)/);
  const serviceRpc = sql.split("create or replace function public.update_itc_service_authorization(")[1]?.split("end $$;")[0] ?? "";
  assert.match(serviceRpc, /where id=p_id and workspace='APP' and not is_deleted for update/);
  assert.doesNotMatch(serviceRpc, /set status=|set service_start=|set employee_ids=/);
  assert.match(service, /adminAuthorizationOnly && editing\) await updateItcServiceAuthorization/);
  assert.match(sql, /revoke select on public\.main_daily_attendance from public,anon,authenticated/);
  assert.doesNotMatch(sql.match(/grant select \([^;]*\) on public\.main_daily_attendance/s)?.[0] ?? "", /suspension_date_id|suspension_original_metrics/);
  assert.match(sql, /workspace='WAIS' and not is_deleted/);
  assert.match(sql, /unified_admin_live_.*not is_deleted/s);
  assert.match(sql, /unified_admin_live_exemption_storage/);
});

test("direct Admin attendance writes are blocked without blocking Admin reads", () => {
  assert.doesNotMatch(sql, /unified_admin_no_\w+.*as restrictive\s+for all/s);
  for (const table of ["late_records", "exemptions", "leave_requests", "absences"]) {
    assert.match(sql, new RegExp(`on public\\.${table} as restrictive\\s+for insert`));
    assert.match(sql, new RegExp(`on public\\.${table} as restrictive\\s+for update`));
    assert.match(sql, new RegExp(`on public\\.${table} as restrictive\\s+for delete`));
  }
});

test("referenced legacy columns exist and Exemption identity checks fail closed", () => {
  assert.match(softDelete, /'memo_reads'[\s\S]*?add column if not exists is_deleted\s+boolean/);
  assert.match(pictures, /create table if not exists public\.exemption_pictures[\s\S]*?storage_path text not null/);
  assert.match(sql, /x\.approval_status is distinct from 'pending'/);
  assert.match(sql, /l\.workspace is distinct from x\.workspace/);
  assert.match(sql, /l\.work_date is distinct from x\.work_date/);
  assert.match(sql, /l\.employee_id is null and not coalesce\(/);
  assert.match(sql, /employee_name_key\(l\.employee_name\)=public\.employee_name_key\(e\.full_name\)/);
  assert.match(sql, /Legacy late record employee is ambiguous/);
});

test("legacy generic review cannot bypass specialized approval or Suspension RPC guards", () => {
  assert.match(sql, /revoke all on function public\.review_manual_hr_request\(text,text,text,text\)\s+from public,anon,authenticated/);
  assert.match(suspension, /create function public\.suspension_require_hr\(\)[\s\S]*?v_role<>'HR'/);
  for (const name of ["suspension_impact", "save_suspension", "cancel_suspension", "active_suspension_count", "suspension_correction_impact", "correct_suspension_dates", "delete_suspension", "suspension_restore_impact", "list_deleted_suspensions", "restore_suspension"]) {
    const body = suspension.split(`create function public.${name}(`)[1]?.split("end $$;")[0] ?? "";
    assert.match(body, /perform public\.suspension_require_hr\(\)/, name);
  }
});
