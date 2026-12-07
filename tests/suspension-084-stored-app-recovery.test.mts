import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const sql = read("../supabase/migrations/084_stored_app_suspension_late_recovery.sql");
const page = read("../src/pages/Suspension.tsx");
const service = read("../src/services/suspensionService.ts");

test("stored preview is HR scoped and requires a unique active source and matching Late snapshot", () => {
  assert.match(sql, /v_base:=public\.suspension_verified_app_late_preview\(p_id,p_date\)/);
  assert.match(sql, /emp\.id=s\.employee_id and emp\.workspace='APP'/);
  assert.match(sql, /fx\.employee_id=v_employee\.id and fx\.reconciled_at is null/);
  assert.match(sql, /fx\.table_name='late_records' and fx\.effect_kind='prevented'/);
  assert.match(sql, /v_snapshot->>'source_file_id' is distinct from v_base->>'source_file_id'/);
  assert.match(sql, /suspension_legacy_name_matches/);
  assert.match(sql, /v_seconds<>\(v_snapshot->>'minutes_late'\)::integer\*60/);
  assert.match(sql, /'record_type','Late Record'/);
});

test("Joseph's 8:14:56 AM snapshot is accepted and normalized; 896 seconds remains 14m 56s", () => {
  const pattern = sql.match(/if coalesce\(btrim\(v_snapshot->>'time_in'\),''\) !~\*\s*'([^']+)'/)?.[1];
  const writePattern = sql.match(/if coalesce\(btrim\(v_attested_snapshot->>'time_in'\),''\) !~\*\s*'([^']+)'/)?.[1];
  assert.ok(pattern, "preview has an explicit attendance-time grammar");
  assert.equal(writePattern, pattern, "preview and confirmation accept the same stored formats");
  const validTime = new RegExp(pattern, "i");
  for (const value of ["8:14:56 AM", "08:14:56", "20:14:56", "12:14:56 PM"])
    assert.ok(validTime.test(value), `${value} must be accepted`);
  for (const value of ["13:14:56 PM", "00:14:56 AM", "8:14 PM", "8:14:56 XM", "25:14:56", "8:14:56.5 AM"])
    assert.ok(!validTime.test(value), `${value} must be rejected`);
  assert.match(sql, /to_char\(\(btrim\(v_snapshot->>'time_in'\)\)::time,'HH24:MI:SS'\)/);
  const joseph = { storedTime: "8:14:56 AM", lateSeconds: 896 };
  assert.ok(validTime.test(joseph.storedTime));
  assert.deepEqual([Math.floor(joseph.lateSeconds / 60), joseph.lateSeconds % 60], [14, 56]);
  assert.match(sql, /v_seconds:=\(v_snapshot->>'total_seconds_late'\)::integer/);
});

test("preview rejects inconsistent deleted-upload duplicates before offering recovery", () => {
  const preview = sql.split("create function public.suspension_stored_app_late_preview(")[1]?.split("create function public.delete_suspension_stored_app_late(")[0] ?? "";
  assert.match(preview, /older\.id<>v_effect_id/);
  assert.match(preview, /deleted\.id is null or not deleted\.is_deleted/);
  assert.match(preview, /older\.original_row->>'time_in' is distinct from v_snapshot->>'time_in'/);
  assert.match(preview, /older\.original_row->>'total_seconds_late' is distinct from v_snapshot->>'total_seconds_late'/);
  assert.match(preview, /Deleted APP upload effects conflict/);
  assert.ok(preview.indexOf("Deleted APP upload effects conflict") < preview.indexOf("return v_base"));
});

test("stored recovery reuses locked atomic 083 reconciliation without fabricated Excel attestation", () => {
  assert.match(sql, /v_stored_snapshot:=p_verified_app_late->>'evidence_mode'='stored_snapshot'/);
  assert.match(sql, /not coalesce\(v_stored_snapshot,false\) and \(/);
  assert.match(sql, /if d=v_attested_date and fx\.id<>v_attested_effect_id then continue; end if;/);
  assert.match(sql, /pg_try_advisory_xact_lock/);
  assert.match(sql, /update public\.suspension_effects set reconciled_at=now\(\)/);
  assert.match(sql, /v_impact:=public\.correct_suspension_dates\(p_id,v_dates,p_reason,true,p_expected_impact,p_verified_app_late\)/);
  assert.match(sql, /deleted_effective_dates=v_dates/);
  assert.match(sql, /'evidence_mode','stored_snapshot'/);
  assert.match(sql, /'verified_by',auth\.uid\(\)/);
  assert.doesNotMatch(service, /sheet_name: "Stored snapshot"/);
});

test("UI shows stored evidence, offers Restore & Delete, and retains manual verification fallback", () => {
  assert.match(service, /rpc\("suspension_stored_app_late_preview"/);
  assert.match(service, /rpc\("delete_suspension_stored_app_late"/);
  assert.match(page, /const storedSource = await previewStoredAppLate/);
  assert.match(page, /storedSource\.employee_name.*storedSource\.date/);
  assert.match(page, /storedSource\.time_in.*storedSource\.late_seconds/);
  assert.match(page, /deleted-upload duplicate\(s\)/);
  assert.match(page, /recoveryAction\?\.storedSource \? "Restore & Delete"/);
  assert.match(page, /const evidenceSource = await previewVerifiedAppLate/);
  assert.match(page, /No attendance records are affected/);
});

test("stored-evidence deletion sends the exact Migration 084 RPC parameter names", () => {
  const call = service.split('rpc("delete_suspension_stored_app_late", {')[1]?.split("\n  });")[0] ?? "";
  assert.match(call, /p_id:/);
  assert.match(call, /p_reason:/);
  assert.match(call, /p_confirm_impact:/);
  assert.match(call, /p_expected_impact:/);
  assert.match(call, /p_verified_app_late:/);
  assert.doesNotMatch(call, /p_stored_app_late:/);
  assert.match(sql, /delete_suspension_stored_app_late\(p_id uuid,p_reason text,\s*p_confirm_impact boolean,p_expected_impact jsonb,p_verified_app_late jsonb\)/);
});
