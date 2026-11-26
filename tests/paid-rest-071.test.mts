import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { classifyUploadedTimeIn } from "../src/utils/attendanceForms.ts";

const read = (name: string) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
const migration = read("071_paid_rest_halfday_reconciliation.sql");
const reconcile = migration.match(/create or replace function public\.reconcile_paid_rest_day[\s\S]*?end \$\$;/)?.[0] ?? "";

test("069 and 070 remain byte-for-byte unchanged", () => {
  const hash = (name: string) => createHash("sha256").update(read(name)).digest("hex").toUpperCase();
  assert.equal(hash("069_paid_rest.sql"), "C4C5CA943E98E1EAD83E075B378538FD3B9832D56118C0DD41147B2777B91BA5");
  assert.equal(hash("070_paid_rest_attendance_classification.sql"), "474B1651AB51EFD75C6E2199BB30BE51F526147F156AA214B174324937F937F4");
});

test("071 installs one replacement reconciler in a transaction without top-level attendance DML", () => {
  assert.match(migration, /^begin;[\s\S]*commit;\s*$/m);
  assert.equal((migration.match(/create or replace function public\.reconcile_paid_rest_day/g) ?? []).length, 1);
  assert.doesNotMatch(migration.replace(reconcile, ""), /^\s*(?:insert|update|delete)\s+/im);
});

test("legacy generated Half-Day can link without source ID or time, without inventing provenance", () => {
  assert.match(reconcile, /legacy_half_day:=r\.tab='half_day_records'[\s\S]*?source_file_id_text[\s\S]*?source_time_in/);
  assert.match(reconcile, /kind='half_day_paid' and legacy_half_day/);
  assert.match(reconcile, /update public\.half_day_records set paid_rest_id=grant_row\.id/);
  assert.doesNotMatch(reconcile, /update public\.half_day_records set (?:source_file_id|source_time_in)=/);
  assert.doesNotMatch(reconcile, /update public\.paid_rest_upload_punches set time_in=|update public\.main_daily_attendance set first_in=/);
});

test("weekday 12:00 through 13:00 stays Half-Day; 13:01 stays one-minute generated Undertime", () => {
  const day = "2026-10-23";
  for (const [hour, minute, second] of [[12, 0, 0], [12, 0, 30], [12, 59, 0], [13, 0, 0]]) {
    assert.equal(classifyUploadedTimeIn(day, hour, minute, second).kind, "half_day");
  }
  assert.deepEqual(classifyUploadedTimeIn(day, 13, 1, 0), { kind: "undertime", from: "13:00", to: "13:01", minutes: 1 });
  assert.equal((reconcile.match(/(?:q\.time_in|source_clock)>=time '12:00'/g) ?? []).length, 4);
  assert.doesNotMatch(reconcile, /(?:q\.time_in|source_clock)>=time '12:01'/);
  assert.match(reconcile, /source_clock<=afternoon_start\)\) then kind:='half_day_paid'/);
  assert.match(reconcile, /elsif full_morning and source_clock>afternoon_start then kind:='undertime_paid'/);
});

test("Saturday 11:00 through 11:15 has a verified Half-Day path and later punches keep Undertime", () => {
  const day = "2026-10-24";
  assert.equal(classifyUploadedTimeIn(day, 11, 0, 0).kind, "half_day");
  assert.equal(classifyUploadedTimeIn(day, 11, 15, 0).kind, "undertime");
  assert.match(reconcile, /q\.time_in>time '11:00' and q\.time_in<=time '11:15'/);
  assert.match(reconcile, /q\.time_in=public\.parse_itc_clock_time\(u\.time_in\)/);
  assert.match(reconcile, /public\.paid_rest_source_live\('APP',to_jsonb\(u\)\)/);
  assert.match(reconcile, /'half_day_created',to_jsonb\(sat_half_day\)/);
  assert.match(migration, /effect_kind in \('suppression','saturday_minutes','main_flags','half_day_paid','undertime_paid','half_day_created'\)/);
  assert.match(reconcile, /elsif full_morning and extract\(dow from p_date\)=6 and source_clock<=time '15:15' then kind:='saturday_minutes'/);
});

test("WAIS Saturday Half-Day uses the canonical biometric first-in without changing it", () => {
  assert.match(reconcile, /a\.first_in>time '11:00' and a\.first_in<=time '11:15'/);
  assert.match(reconcile, /a\.first_in_source='biometric' and a\.manual_first_in_at is null/);
  assert.match(reconcile, /public\.paid_rest_source_live\('WAIS',to_jsonb\(a\)\)/);
  assert.match(reconcile, /sat_main\.source_file_id,sat_main\.source_file_id::text,sat_main\.first_in,grant_row\.id/);
  assert.doesNotMatch(reconcile, /update public\.main_daily_attendance set first_in=/);
});

test("WAIS return review uses verified first-in within the Paid Rest window, never checkout Undertime", () => {
  const returnWindow = (saturday: boolean, clock: string | null, verified: boolean) =>
    verified && clock !== null && clock >= (saturday ? "11:00:00" : "12:00:00")
      && clock <= (saturday ? "11:15:00" : "13:00:00");
  assert.equal(returnWindow(false, "12:00:00", true), true);
  assert.equal(returnWindow(false, "13:00:00", true), true);
  assert.equal(returnWindow(false, "13:01:00", true), false);
  assert.equal(returnWindow(true, "11:15:00", true), true);
  assert.equal(returnWindow(true, "11:15:01", true), false);
  assert.equal(returnWindow(false, null, false), false);
  assert.equal(returnWindow(false, "12:30:00", false), false);
  assert.match(reconcile, /wais_return_in_window boolean:=false/);
  assert.match(reconcile, /source_clock<=afternoon_start\s+and r\.data->>'first_in_source'='biometric'/);
  assert.match(reconcile, /public\.paid_rest_source_live\(p_workspace,r\.data\) then wais_return_in_window:=true/);
  assert.match(reconcile, /when p_workspace='WAIS'\s+then not wais_return_in_window else not has_punch/);
  assert.doesNotMatch(reconcile, /update public\.main_daily_attendance set[^;]*undertime_minutes/i);
  assert.doesNotMatch(reconcile, /update public\.main_daily_attendance set[^;]*first_in\s*=/i);
  assert.doesNotMatch(reconcile, /insert into public\.generated_undertimes/);
});

test("post-cutoff Half-Day needs a matching generated Undertime before suppression", () => {
  assert.match(reconcile, /source_clock>afternoon_start[\s\S]*?not exists\(select 1 from public\.generated_undertimes u/);
  assert.match(reconcile, /public\.parse_itc_clock_time\(u\.time_in\)=source_clock/);
  assert.match(reconcile, /Post-cutoff Half-Day has no matching generated Undertime/);
});

test("only selected active Paid Rest grants can create effects; partial periods cannot claim a full morning", () => {
  assert.match(reconcile, /if grant_row\.id is not null then[\s\S]*?full_morning:=/);
  assert.match(reconcile, /if p_workspace='APP' and extract\(dow from p_date\)=6 and full_morning/);
  assert.match(reconcile, /if full_morning and \(legacy_half_day or/);
});

test("manual records and linked exemptions retain precedence", () => {
  assert.match(reconcile, /h\.source_type in \('attendance_upload','system_generated'\)/);
  assert.match(reconcile, /public\.manual_undertimes/);
  assert.match(reconcile, /public\.manual_late_records/);
  assert.match(reconcile, /public\.exemptions x where x\.late_record_id/);
  assert.match(reconcile, /Paid Rest cannot suppress a Late with a linked exemption/);
  assert.match(reconcile, /r\.data->>'first_in_source' is distinct from 'manual'/);
});

test("revocation removes only Paid Rest-owned markers and created Half-Day", () => {
  assert.match(reconcile, /eff\.effect_kind='half_day_created' and current_row->>'paid_rest_id'=eff\.paid_rest_id::text/);
  assert.match(reconcile, /deleted_reason='paid_rest_reconcile_reset',paid_rest_id=null/);
  assert.match(reconcile, /eff\.effect_kind='half_day_paid' and current_row->>'paid_rest_id'=eff\.paid_rest_id::text/);
  assert.match(reconcile, /update public\.generated_undertimes set paid_rest_id=null/);
  assert.match(reconcile, /perform public\.reconcile_main_service_day/);
  assert.match(reconcile, /perform public\.reconcile_itc_service_attendance_053/);
});
