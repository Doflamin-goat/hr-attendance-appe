import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const sql = read("../supabase/migrations/085_permanently_delete_suspension.sql");
const service = read("../src/services/suspensionService.ts");
const page = read("../src/pages/RecycleBin.tsx");

test("permanent deletion requires a soft-deleted record in the caller's HR scope", () => {
  assert.match(sql, /perform public\.suspension_require_hr\(\)/);
  assert.match(sql, /where id=p_id and is_deleted\s+and workspace=public\.attendance_workspace\(\)\s+and hr_scope=public\.attendance_hr_scope\(\)\s+for update/);
  assert.match(sql, /revoke all on function public\.permanently_delete_suspension\(uuid,text\)\s+from public,anon,authenticated/);
  assert.match(sql, /grant execute on function public\.permanently_delete_suspension\(uuid,text\)\s+to authenticated/);
});

test("attendance dependencies fail closed and reconciled effects are audited before removal", () => {
  assert.match(sql, /c\.confdeltype in \('c','n','d'\)/);
  assert.match(sql, /d\.state='effective'/);
  assert.match(sql, /fx\.reconciled_at is null/);
  assert.match(sql, /from public\.main_daily_attendance m\s+join public\.suspension_dates d on d\.id=m\.suspension_date_id/);
  assert.ok(sql.indexOf("insert into public.audit_logs") < sql.indexOf("delete from public.suspension_effects"));
  assert.match(sql, /'suspension',to_jsonb\(s\)/);
  assert.match(sql, /'reconciled_effects',v_effects/);
  assert.doesNotMatch(sql, /delete from public\.(main_daily_attendance|absences|late_records|generated_undertimes|half_day_records)/);
});

test("Recycle Bin uses the scoped RPC and removes only the confirmed Suspension from its count", () => {
  assert.match(service, /rpc\("permanently_delete_suspension", \{\s*p_id: id, p_reason: reason\.trim\(\) \|\| null/);
  assert.match(page, /isSuspensionHr && <Card padded=\{false\}>/);
  assert.match(page, /setDeletedSuspensions\(current => current\.filter\(item => item\.id !== row\.id\)\)/);
  assert.match(page, /Deletion Reason \(Optional\)/);
  assert.match(page, /This Suspension cannot be restored after deletion/);
  assert.match(page, /Delete Permanently<\/Button>/);
  assert.match(page, /deletedAttendanceCount > 0 && \(/);
});
