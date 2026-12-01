import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { paidRestDefaultTimes, validPaidRestTimes } from "../src/utils/paidRestTime.ts";

const page = readFileSync(new URL("../src/pages/PaidRest.tsx", import.meta.url), "utf8");
const service = readFileSync(new URL("../src/services/paidRestService.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/070_paid_rest_attendance_classification.sql", import.meta.url), "utf8");
const halfDay = readFileSync(new URL("../src/pages/HalfDay.tsx", import.meta.url), "utf8");
const undertime = readFileSync(new URL("../src/pages/Undertime.tsx", import.meta.url), "utf8");

test("weekday and Saturday default periods and morning-only time validation", () => {
  assert.deepEqual(paidRestDefaultTimes("2026-10-23"), { start: "08:00", end: "12:00" });
  assert.deepEqual(paidRestDefaultTimes("2026-10-24"), { start: "07:00", end: "11:15" });
  assert.equal(validPaidRestTimes("2026-10-23", "08:00", "12:00"), true);
  assert.equal(validPaidRestTimes("2026-10-24", "07:15", "11:15"), true);
  assert.equal(validPaidRestTimes("2026-10-24", "07:15", "11:16"), false);
  assert.equal(validPaidRestTimes("2026-10-23", "12:00", "08:00"), false);
  assert.equal(validPaidRestTimes("2026-10-25", "08:00", "12:00"), false);
});

test("one searchable Service control, derived date, editable period, and manual employee selection", () => {
  assert.equal((page.match(/<label[^>]*>Service Reference <span aria-hidden="true" className="text-danger-600">\*<\/span><\/label>/g) ?? []).length, 1);
  assert.doesNotMatch(page, /Search Service Reference|Service Start \(Manila\)|Service End \(Manila\)/);
  assert.match(page, /role="combobox"/);
  assert.match(page, /event\.serviceRef} \$\{event\.client} \$\{event\.location}/);
  assert.match(page, /<Input label="Rest Date" type="date" value=\{form\.restDate} readOnly/);
  assert.match(page, /<Input label="Rest Start" required type="time"/);
  assert.match(page, /<Input label="Rest End" required type="time"/);
  assert.match(page, /setForm\(\{ serviceId: id, employeeIds: \[\]/);
  assert.match(page, /checked=\{form\.employeeIds\.includes\(id\)\}/);
  assert.match(page, /setForm\(\{ serviceId: first\.serviceEventId, employeeIds: members\.map\(row => row\.employeeId\)/);
  assert.match(page, /title=\{pendingSave\?\.editingId \? "Confirm Paid Rest update"/);
});

test("record times and employee selection are sent to the new RPC signatures", () => {
  assert.match(service, /p_rest_start: restStart, p_rest_end: restEnd/);
  assert.match(service, /p_employee_ids: employeeIds/);
  assert.match(service, /restStart: String\(row\.rest_start/);
  assert.match(migration, /drop function public\.create_paid_rest_records\(uuid,uuid\[\],date,text\)/);
  assert.match(migration, /drop function public\.update_paid_rest_record\(uuid,date,text\)/);
  assert.match(migration, /public\.paid_rest_require_hr\(s\.workspace\)/);
  assert.match(migration, /public\.paid_rest_eligible\(s\.id,employee/);
});

test("verified Half-Day remains visible and linked only for full-morning Paid Rest", () => {
  assert.match(migration, /full_morning:=coalesce\(grant_row\.rest_start/);
  assert.match(migration, /kind:='half_day_paid'/);
  assert.match(migration, /update public\.half_day_records set paid_rest_id=grant_row\.id/);
  assert.match(migration, /paid_rest_id=null where id::text=eff\.row_id/);
  assert.match(halfDay, /record\.paidRestId && <Badge tone="success">Paid Rest<\/Badge>/);
  assert.match(halfDay, /"Morning Paid Rest"/);
});

test("weekday and Saturday reporting windows preserve post-cutoff exceptions", () => {
  assert.match(migration, /source_clock>=time '11:00'/);
  assert.doesNotMatch(migration, /(?:source_clock|q\.time_in)>time '12:00'/);
  assert.equal((migration.match(/(?:source_clock|q\.time_in)>=time '12:01'/g) ?? []).length, 4);
  assert.match(migration, /source_clock<=afternoon_start then kind:='half_day_paid'/);
  assert.match(migration, /afternoon_start:=case when extract\(dow from p_date\)=6 then time '11:15' else time '13:00' end/);
  assert.match(migration, /kind:='saturday_minutes'/);
  assert.match(migration, /kind:='undertime_paid'/);
  assert.match(migration, /update public\.generated_undertimes set paid_rest_id=grant_row\.id/);
  assert.match(undertime, /Morning covered by Paid Rest/);
  assert.doesNotMatch(migration, /update public\.paid_rest_upload_punches set time_in=/);
});

test("weekday Paid Rest Half-Day boundary starts at 12:01 and ends at 1:00 inclusive", () => {
  const weekdayQualifies = (time: string) => time >= "12:01:00" && time <= "13:00:00";
  const cases: Array<[string, boolean]> = [
    ["12:00:00", false], ["12:00:30", false], ["12:00:59", false],
    ["12:01:00", true], ["12:30:00", true], ["13:00:00", true], ["13:00:01", false],
  ];
  for (const [time, expected] of cases) assert.equal(weekdayQualifies(time), expected, time);
  assert.match(migration, /source_clock>=time '12:01'[\s\S]*?source_clock<=afternoon_start then kind:='half_day_paid'/);
  assert.match(migration, /elsif full_morning and source_clock>afternoon_start then kind:='undertime_paid'/);
});

test("migration retains exemption, manual-record, and workspace guards without historical DML", () => {
  assert.match(migration, /Paid Rest cannot suppress a Late with a linked exemption; HR review required/);
  assert.match(migration, /h\.source_type='manual'/);
  assert.match(migration, /public\.paid_rest_source_live\(p_workspace,r\.data\)/);
  assert.match(migration, /reconcile_main_service_day/);
  assert.match(migration, /reconcile_itc_service_attendance_053/);
  assert.doesNotMatch(migration, /^(?:update|delete|insert)\s+public\./im);
  assert.match(migration, /revoke all on function public\.paid_rest_validate_period/);
});
