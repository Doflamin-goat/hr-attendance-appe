import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/069_paid_rest.sql", import.meta.url), "utf8");
const dateExemptionMigration = readFileSync(new URL("../supabase/migrations/040_date_exemption_rules_and_admin_visibility.sql", import.meta.url), "utf8");
const service = readFileSync(new URL("../src/services/attendanceService.ts", import.meta.url), "utf8");
const context = readFileSync(new URL("../src/context/AttendanceContext.tsx", import.meta.url), "utf8");
const rpc = migration.slice(migration.indexOf("create function public.save_itc_attendance_upload("), migration.indexOf("revoke all on function public.paid_rest_require_hr("));
const appClient = service.slice(service.indexOf('if (workspace === "APP") {', service.indexOf("export async function saveUploadedAttendanceFile")), service.indexOf("const insertPayload:", service.indexOf("export async function saveUploadedAttendanceFile")));
const lateStage = rpc.slice(rpc.indexOf("for item in select value from jsonb_array_elements(p_lates)"), rpc.indexOf("for item in select value from jsonb_array_elements(p_undertimes)"));
const undertimeStage = rpc.slice(rpc.indexOf("for item in select value from jsonb_array_elements(p_undertimes)"), rpc.indexOf("for item in select value from jsonb_array_elements(p_half_days)"));
const lateReconciliation = rpc.slice(rpc.indexOf("-- Serialize competing APP uploads"), rpc.indexOf("insert into public.uploaded_files"));
const exemptionLinkGuard = migration.slice(migration.indexOf("create function public.protect_app_exemption_late_link()"), migration.indexOf("-- One RPC call is one PostgreSQL transaction"));
const paidRestReconciliation = migration.slice(migration.indexOf("create function public.reconcile_paid_rest_day("), migration.indexOf("create function public.record_itc_upload_punches("));
const generatedHalfDay = migration.slice(migration.indexOf("create function public.create_generated_half_day("), migration.indexOf("create function public.protect_app_exemption_late_link()"));

test("APP client submits one database RPC and exits before legacy separate writes", () => {
  assert.match(appClient, /supabase\.rpc\("save_itc_attendance_upload"/);
  assert.match(appClient, /if \(error\) throw error;\s*return rowId\(data\)/);
  assert.doesNotMatch(appClient, /\.from\(|record_itc_upload_punches|create_generated_half_day/);
});

test("atomic RPC includes file, punch, Late, Undertime, and Half-Day stages", () => {
  const stages = ["insert into public.uploaded_files", "perform public.record_itc_upload_punches", "insert into public.late_records", "insert into public.generated_undertimes", "perform public.create_generated_half_day"];
  let previous = -1;
  for (const stage of stages) {
    const current = rpc.indexOf(stage);
    assert.ok(current > previous, `Missing or unordered ${stage}`);
    previous = current;
  }
  assert.doesNotMatch(rpc, /exception\s+when/i, "A swallowed SQL exception could commit partial data");
});

test("idempotency is workspace-scoped and serialized by a primary key", () => {
  assert.match(migration, /create table public\.itc_attendance_upload_requests[\s\S]*?upload_id uuid primary key/);
  assert.match(rpc, /perform public\.paid_rest_require_hr\('APP'\)/);
  assert.match(rpc, /on conflict\(upload_id\) do nothing/);
  assert.match(rpc, /where upload_id=p_upload_id for update/);
  assert.match(rpc, /prior\.payload is distinct from authoritative_payload/);
  assert.match(rpc, /return prior\.uploaded_file_id/);
});

test("retry key survives uncertain failure and is released after confirmed save", () => {
  assert.match(context, /sessionStorage\.getItem\(retryStorageKey\)/);
  assert.match(context, /sessionStorage\.setItem\(retryStorageKey, uploadRequestId\)/);
  assert.match(context, /await saveUploadedAttendanceFile\([\s\S]*?parsedItcPunches,\s*uploadRequestId/);
  assert.match(context, /sessionStorage\.removeItem\(retryStorageKey\)/);
  assert.match(service, /uploadId \?\? Date\.now\(\)/);
});

test("all exception rows retain the new upload source and validate matched employee punches", () => {
  assert.match(rpc, /e\.workspace='APP' and e\.hr_scope='ITC'/);
  assert.match(rpc, /q\.source_file_id=p_upload_id and q\.employee_id=employee and q\.work_date=day and q\.time_in=punch_time/);
  assert.match(rpc, /p_upload_id::text,p_file_name/);
  assert.match(rpc, /p_file_name,p_upload_id,punch_time/);
});

test("Late and Undertime reject NULL, unknown, cross-workspace, or inactive employee UUIDs", () => {
  for (const [kind, stage] of [["Late", lateStage], ["Undertime", undertimeStage]] as const) {
    assert.match(stage, new RegExp(`if employee is null then raise exception '${kind} row requires a resolved APP ITC employee UUID'`));
    assert.match(stage, /where e\.id=employee\s+and e\.workspace='APP' and e\.hr_scope='ITC'/);
    assert.match(stage, /not e\.is_deleted and e\.employment_status='active'/);
    assert.match(stage, /if employee_name is null then raise exception/);
    assert.doesNotMatch(stage, /employee is not null and not exists/);
  }
});

test("valid UUID still requires the exact same-source employee/date/time punch", () => {
  for (const stage of [lateStage, undertimeStage]) {
    assert.match(stage, /or not exists\(select 1 from public\.paid_rest_upload_punches q\s+where q\.source_file_id=p_upload_id and q\.employee_id=employee and q\.work_date=day and q\.time_in=punch_time\)/);
    assert.match(stage, /values\('APP',employee,employee_name,day,item->>'timeIn'/);
  }
});

test("ambiguous importer names have no UUID and fail closed; a mixed payload aborts the whole RPC", () => {
  assert.match(context, /resolvedEmployees\.length === 1 \? resolvedEmployees\[0\] : undefined/);
  assert.match(context, /const matchedEmployeeId = matchedEmployee\?\.id/);
  assert.match(lateStage, /if employee is null then raise exception/);
  assert.match(undertimeStage, /if employee is null then raise exception/);
  assert.doesNotMatch(rpc, /exception\s+when/i);
});

test("newer generated Undertime replaces only older generated rows; manual tables are untouched", () => {
  assert.match(rpc, /source_file_id is distinct from p_upload_id::text/);
  assert.match(rpc, /perform public\.lock_undertime_identity\('APP',employee,day\)/);
  assert.doesNotMatch(rpc, /update public\.manual_|delete from public\.manual_/);
});

test("newer APP punch supersedes an older generated Late before inserting a replacement or recording an on-time punch", () => {
  assert.match(lateReconciliation, /from jsonb_array_elements\(p_punches\)/);
  assert.match(lateReconciliation, /l\.workspace='APP' and l\.employee_id=source_day\.employee_id\s+and l\.work_date=source_day\.work_date and not l\.is_deleted/);
  assert.match(lateReconciliation, /f\.id::text=old_late\.source_file_id\s+and f\.workspace='APP' and not f\.is_deleted/);
  assert.match(lateReconciliation, /update public\.late_records set is_deleted=true,deleted_at=now\(\),deleted_by=auth\.uid\(\),\s+deleted_reason='superseded_by_new_upload'/);
  assert.ok(rpc.indexOf("update public.late_records set is_deleted=true", rpc.indexOf("-- Serialize competing APP uploads")) < rpc.indexOf("perform public.record_itc_upload_punches(p_upload_id,p_punches)"));
  assert.doesNotMatch(lateReconciliation, /update public\.manual_late_records|delete from public\.late_records/);
});

test("pending and reviewed exemptions stop automatic Late replacement before the date-rule insert trigger runs", () => {
  assert.match(lateReconciliation, /x\.approval_status='pending'/);
  assert.match(lateReconciliation, /x\.late_record_id=old_late\.id/);
  assert.match(lateReconciliation, /HR review required/);
  assert.ok(rpc.indexOf("x.late_record_id=old_late.id") < rpc.indexOf("insert into public.late_records"));
  assert.doesNotMatch(lateReconciliation, /update public\.exemptions|delete from public\.exemptions/);
  assert.match(dateExemptionMigration, /create trigger late_records_date_exemption_rule after insert on public\.late_records/);
  assert.doesNotMatch(rpc, /exception\s+when/i);
});

test("APP and WAIS exemption link writers lock the Late row and reject an inactive Late", () => {
  assert.match(dateExemptionMigration, /insert into public\.exemptions\(/);
  assert.match(exemptionLinkGuard, /before insert or update of late_record_id,workspace,work_date on public\.exemptions/);
  assert.match(exemptionLinkGuard, /if new\.workspace not in \('APP','WAIS'\) or new\.late_record_id is null then return new/);
  assert.match(exemptionLinkGuard, /where l\.id=new\.late_record_id and l\.workspace=new\.workspace and l\.work_date=new\.work_date\s+and not l\.is_deleted for update/);
  assert.match(exemptionLinkGuard, /if linked_late_id is null then\s+raise exception 'Active Late in the exemption workspace required before creating a linked exemption'/);
  assert.match(exemptionLinkGuard, /revoke all on function public\.protect_app_exemption_late_link\(\) from public,anon,authenticated/);
  assert.match(lateReconciliation, /for old_late in select l\.id,l\.source_file_id from public\.late_records l[\s\S]*?for update[\s\S]*?x\.late_record_id=old_late\.id/);
  assert.ok(migration.indexOf("create trigger protect_app_exemption_late_link") < migration.indexOf("create function public.save_itc_attendance_upload("));
});

test("Paid Rest locks generated Late before suppression and blocks every linked exemption status", () => {
  const lateGuard = paidRestReconciliation.slice(paidRestReconciliation.indexOf("if kind is null then continue; end if;"), paidRestReconciliation.indexOf("if not public.paid_rest_source_live(p_workspace,r.data)"));
  assert.match(lateGuard, /if r\.tab='late_records' then[\s\S]*?from public\.late_records l[\s\S]*?not l\.is_deleted for update/);
  assert.match(lateGuard, /if not found then continue; end if/);
  assert.match(lateGuard, /exists\(select 1 from public\.exemptions x where x\.late_record_id=r\.row_id::bigint\)/);
  assert.doesNotMatch(lateGuard, /approval_status\s*=/);
  assert.match(lateGuard, /raise exception 'Paid Rest cannot suppress a Late with a linked exemption; HR review required'/);
  assert.ok(paidRestReconciliation.indexOf("if r.tab='late_records' then", paidRestReconciliation.indexOf("if kind is null then continue; end if;")) < paidRestReconciliation.indexOf("insert into public.paid_rest_effects"));
  assert.doesNotMatch(paidRestReconciliation, /update public\.exemptions|delete from public\.exemptions|exception\s+when/i);
});

test("Paid Rest and exemption writers coordinate through the same Late lock", () => {
  assert.match(exemptionLinkGuard, /and not l\.is_deleted for update/);
  assert.match(paidRestReconciliation, /and l\.work_date=p_date and not l\.is_deleted for update;[\s\S]*?x\.late_record_id=r\.row_id::bigint/);
  assert.match(paidRestReconciliation, /if not public\.paid_rest_source_live\(p_workspace,r\.data\)[\s\S]*?paid_rest_superseded_upload/);
  assert.match(paidRestReconciliation, /if kind='suppression' then[\s\S]*?deleted_reason=''paid_rest_morning''/);
});

test("exemption conflict leaves grant, revocation, manual Lates, and Service coverage transactional", () => {
  assert.match(paidRestReconciliation, /perform public\.reconcile_main_service_day\(p_employee,p_date\)/);
  assert.match(paidRestReconciliation, /perform public\.reconcile_itc_service_attendance_053\(r\.id\)/);
  assert.match(paidRestReconciliation, /from public\.manual_late_records m[\s\S]*?kind:='suppression'/);
  assert.match(migration, /insert into public\.paid_rest_records[\s\S]*?perform public\.reconcile_paid_rest_day\(s\.workspace,employee,p_rest_date\)/);
  assert.match(migration, /status='revoked'[\s\S]*?perform public\.reconcile_paid_rest_day\(p\.workspace,p\.employee_id,p\.rest_date\)/);
  assert.doesNotMatch(paidRestReconciliation, /exception\s+when/i);
});

test("concurrent APP uploads serialize employee/day replacement and duplicate retry returns without new Late inserts", () => {
  assert.match(lateReconciliation, /select distinct \(p->>'employeeId'\)::uuid as employee_id,\(p->>'workDate'\)::date as work_date\s+from jsonb_array_elements\(p_punches\) p\s+order by employee_id,work_date/);
  assert.match(lateReconciliation, /pg_advisory_xact_lock\(hashtextextended\(/);
  assert.match(rpc, /on conflict\(upload_id\) do nothing[\s\S]*?return prior\.uploaded_file_id;[\s\S]*?-- Serialize competing APP uploads/);
  assert.match(rpc, /Only one generated Late per APP employee and work date is allowed/);
  assert.match(lateReconciliation, /l\.employee_id is null[\s\S]*?unresolved legacy identity; HR review required/);
  assert.match(rpc, /p_upload_id::text,p_file_name/);
});

test("Paid Rest, Service, and RLS remain linked to existing scoped functions", () => {
  assert.match(rpc, /perform public\.record_itc_upload_punches\(p_upload_id,p_punches\)/);
  assert.match(migration, /create trigger zz_paid_rest_late/);
  assert.match(migration, /create trigger zz_paid_rest_undertime/);
  assert.match(migration, /alter table public\.itc_attendance_upload_requests enable row level security/);
  assert.match(migration, /revoke all on public\.itc_attendance_upload_requests from public,anon,authenticated/);
  assert.match(migration, /public\.save_itc_attendance_upload\(uuid,text,text,jsonb,jsonb,jsonb,jsonb\) to authenticated/);
});

test("standalone punch helper has no direct client EXECUTE grant; atomic RPC retains its grant", () => {
  const revoke = migration.slice(migration.lastIndexOf("revoke all on function public.create_paid_rest_records"), migration.lastIndexOf("grant execute on function public.create_paid_rest_records"));
  const grant = migration.slice(migration.lastIndexOf("grant execute on function public.create_paid_rest_records"));
  assert.match(revoke, /public\.record_itc_upload_punches\(uuid,jsonb\)[\s\S]*?from public,anon,authenticated/);
  assert.doesNotMatch(grant, /public\.record_itc_upload_punches\(uuid,jsonb\)/);
  assert.match(grant, /public\.save_itc_attendance_upload\(uuid,text,text,jsonb,jsonb,jsonb,jsonb\) to authenticated/);
  assert.match(migration, /create function public\.record_itc_upload_punches\([\s\S]*?security definer set search_path=''/);
  assert.match(rpc, /perform public\.paid_rest_require_hr\('APP'\)[\s\S]*?perform public\.record_itc_upload_punches\(p_upload_id,p_punches\)/);
  assert.doesNotMatch(migration, /\b(?:set role|alter function public\.(?:record_itc_upload_punches|save_itc_attendance_upload)[^;]*owner to)\b/i);
});

test("WAIS HR retains direct generated Half-Day access while APP requires atomic upload", () => {
  const revoke = migration.slice(migration.lastIndexOf("revoke all on function public.create_paid_rest_records"), migration.lastIndexOf("grant execute on function public.create_paid_rest_records"));
  const grant = migration.slice(migration.lastIndexOf("grant execute on function public.create_paid_rest_records"));
  assert.match(revoke, /public\.create_generated_half_day\(text,text,date,text,text,text,uuid,time\)[\s\S]*?from public,anon,authenticated/);
  assert.match(grant, /public\.create_generated_half_day\(text,text,date,text,text,text,uuid,time\)[\s\S]*?to authenticated/);
  assert.match(service, /supabase\.rpc\("create_generated_half_day"/);
  assert.match(generatedHalfDay, /perform public\.paid_rest_require_hr\(p_workspace\)/);
  assert.match(generatedHalfDay, /p_workspace='APP' and current_setting\('watts\.itc_atomic_upload',true\) is distinct from '1'/);
  assert.match(rpc, /perform set_config\('watts\.itc_atomic_upload','1',true\);[\s\S]*?perform public\.create_generated_half_day\('APP'/);
  assert.match(rpc, /perform public\.create_generated_half_day\('APP'/);
  assert.match(migration, /select a\.source_file_id,coalesce\(p_source_time_in,a\.first_in\)/);
});

test("generated Half-Day locks a Late and preserves linked exemptions of every status", () => {
  const guard = generatedHalfDay.slice(generatedHalfDay.indexOf("for old_late in select l.id"), generatedHalfDay.indexOf("update public.late_records set is_deleted=true"));
  assert.match(guard, /from public\.late_records l where l\.workspace=p_workspace[\s\S]*?not l\.is_deleted order by l\.id for update/);
  assert.match(guard, /exists\(select 1 from public\.exemptions x where x\.late_record_id=old_late\.id\)/);
  assert.doesNotMatch(guard, /approval_status\s*=/);
  assert.match(guard, /raise exception 'Generated Half-Day cannot suppress a Late with a linked exemption; HR review required'/);
  assert.doesNotMatch(generatedHalfDay, /update public\.manual_late_records|update public\.exemptions|exception\s+when/i);
});

test("APP upload obtains Paid Rest day gates before Late rows; contention aborts rather than waits", () => {
  const gate = lateReconciliation.slice(0, lateReconciliation.indexOf("for old_late in select"));
  assert.match(gate, /pg_advisory_xact_lock\(hashtextextended\(\s*'itc-late:APP:'/);
  assert.match(gate, /pg_try_advisory_xact_lock\(hashtextextended\(\s*'paid-rest:APP:'/);
  assert.ok(gate.indexOf("'itc-late:APP:'") < gate.indexOf("'paid-rest:APP:'"));
  assert.match(paidRestReconciliation, /if not pg_try_advisory_xact_lock\(hashtextextended\('paid-rest:'/);
  assert.doesNotMatch(paidRestReconciliation, /perform pg_advisory_xact_lock\(hashtextextended\('paid-rest:'/);
  assert.match(migration, /if not pg_try_advisory_xact_lock\(hashtextextended\('paid-rest:'\|\|s\.workspace/);
  assert.doesNotMatch(rpc, /exception\s+when/i);
});

test("install wrapper does not backfill or rewrite historical attendance", () => {
  const installationSql = migration.split("$$").filter((_, index) => index % 2 === 0).join("\n");
  assert.match(installationSql, /\bbegin;[\s\S]*?\bcommit;/i);
  assert.doesNotMatch(installationSql, /^\s*(?:insert|update|delete|truncate)\b/im);
});

test("existing within-file deduplication and fresh-source cross-file behavior remain", () => {
  assert.match(context, /const newFileLateKeys = new Set<string>\(\)/);
  assert.match(context, /const newFileUndertimeKeys = new Set<string>\(\)/);
  assert.doesNotMatch(context.slice(context.indexOf("const parsedLateRecords:"), context.indexOf("await saveUploadedAttendanceFile(")), /uploadedFiles\.flatMap/);
});
