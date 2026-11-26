import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/069_paid_rest.sql", import.meta.url), "utf8");
const sourceLive = migration.slice(migration.indexOf("create function public.paid_rest_source_live"), migration.indexOf("create function public.reconcile_paid_rest_day"));
const reconcile = migration.slice(migration.indexOf("create function public.reconcile_paid_rest_day"), migration.indexOf("create function public.record_itc_upload_punches"));

test("legacy WAIS absence date alone cannot establish live upload provenance", () => {
  assert.doesNotMatch(sourceLive, /source_attendance_date/);
  assert.match(sourceLive, /exists\(select 1 from public\.uploaded_files f/);
  assert.match(reconcile, /cannot safely reconcile legacy attendance without source provenance/);
});

test("afternoon review uses verified afternoon check-ins, not noon or exception timestamps", () => {
  assert.match(reconcile, /afternoon_start:=case when extract\(dow from p_date\)=6 then time '11:15' else time '13:00' end/);
  assert.match(reconcile, /q\.time_in>=afternoon_start/);
  assert.match(reconcile, /r\.tab='main_daily_attendance' and source_clock>=afternoon_start\s+and public\.paid_rest_source_live/);
  assert.doesNotMatch(reconcile, /if source_clock>=case when extract\(dow from p_date\)=6/);
});

test("stale effects are retired without restoring unverified attendance rows", () => {
  assert.match(reconcile, /if source_matches and not manual_conflict and public\.paid_rest_source_live/);
  assert.match(reconcile, /update public\.paid_rest_effects set restored_at=now\(\) where id=eff\.id;/);
  assert.doesNotMatch(reconcile, /if not source_matches or manual_conflict or public\.paid_rest_source_live/);
});
