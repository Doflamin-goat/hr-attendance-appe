import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const sql = read("../supabase/migrations/083_verified_app_suspension_late_recovery.sql");
const page = read("../src/pages/Suspension.tsx");
const service = read("../src/services/suspensionService.ts");

test("verified APP recovery is restricted to one live, source-matched Late snapshot", () => {
  assert.match(sql, /s\.workspace<>'APP' or s\.hr_scope<>'ITC' or cardinality\(p_dates\)<>1/);
  assert.match(sql, /e\.source_file_id=v_attested_source\)<>1/);
  assert.match(sql, /join public\.uploaded_files f on f\.id::text=e\.source_file_id[\s\S]*?not f\.is_deleted[\s\S]*?\)<>1/);
  assert.match(sql, /e\.table_name='late_records' and e\.effect_kind='prevented'/);
  assert.match(sql, /e\.id<>v_attested_effect_id[\s\S]*?not f\.is_deleted/);
  assert.match(sql, /e\.original_row->>'time_in' is distinct from v_attested_snapshot->>'time_in'/);
  assert.match(sql, /v_attested_snapshot->>'total_seconds_late'[\s\S]*?minutes_late/);
  assert.match(sql, /if d=v_attested_date and fx\.id<>v_attested_effect_id then continue; end if;/);
  assert.match(sql, /suspension_legacy_name_matches/);
});

test("deletion requires explicit Excel attestation and remains atomic with the existing correction engine", () => {
  assert.match(sql, /p_verified_app_late->>'confirmed' is distinct from 'true'/);
  assert.match(sql, /nullif\(p_verified_app_late->>'row_number',''\) is null/);
  assert.match(sql, /sheet_name/);
  assert.match(sql, /row_number/);
  assert.match(sql, /public\.suspension_require_hr\(\)/);
  assert.match(sql, /pg_try_advisory_xact_lock/);
  assert.match(sql, /v_impact:=public\.correct_suspension_dates\(p_id,v_dates,p_reason,true,p_expected_impact,p_verified_app_late\)/);
  assert.match(sql, /deleted_effective_dates=v_dates/);
  assert.match(sql, /'verified_app_late'[\s\S]*?'verified_by',auth\.uid\(\)/);
  assert.match(sql, /grant execute on function public\.suspension_verified_app_late_preview[\s\S]*?to authenticated/);
  assert.match(page, /I verified this employee, date and Time In against the original Excel attendance sheet/);
  assert.match(page, /normalizedClock\(evidenceSource\.time_in\)/);
  assert.match(sql, /v_attested_snapshot->>'time_in'\)::time is distinct from v_attested_time/);
  assert.match(page, /deleteSuspensionWithVerifiedAppLate/);
  assert.match(service, /rpc\("delete_suspension_verified_app_late"/);
});

test("ordinary five-argument correction and Recycle Bin restoration remain intact", () => {
  assert.match(sql, /create or replace function public\.correct_suspension_dates\(p_id uuid,p_dates date\[\],p_reason text,\s*p_confirm_impact boolean,p_expected_impact jsonb\) returns jsonb/);
  assert.match(sql, /p_expected_impact,null::jsonb/);
  assert.match(read("../supabase/migrations/080_suspension_management.sql"), /create function public\.restore_suspension/);
});
