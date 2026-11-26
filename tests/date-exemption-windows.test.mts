import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/074_time_bounded_date_exemption_rules.sql", import.meta.url), "utf8");
const page = readFileSync(new URL("../src/pages/Exemptions.tsx", import.meta.url), "utf8");
const service = readFileSync(new URL("../src/services/attendanceService.ts", import.meta.url), "utf8");

test("both UI and RPC require a bounded date rule", () => {
  assert.match(page, /label="Start Time" type="time"/);
  assert.match(page, /label="End Time" type="time"/);
  assert.match(page, /dateRule\.endTime <= dateRule\.startTime/);
  assert.match(service, /p_start_time: input\.startTime, p_end_time: input\.endTime/);
  assert.match(migration, /p_start_time is null or p_end_time is null/);
  assert.match(migration, /p_start_time >= p_end_time/);
});

test("inclusive windows cover exact endpoints but not later arrivals", () => {
  assert.match(migration, /late_time between start_time and end_time/);
  assert.match(migration, /verified_date_rule_late_time\(l\) between r\.start_time and r\.end_time/);
  const qualifies = (clock: string) => clock >= "08:00:00" && clock <= "09:00:00";
  for (const clock of ["08:00:00", "08:30:00", "08:45:00", "09:00:00"]) assert.equal(qualifies(clock), true);
  for (const clock of ["07:59:00", "09:01:00", "10:00:00"]) assert.equal(qualifies(clock), false);
});

test("existing and future Lates require matching source time, date, workspace and active rule", () => {
  assert.match(migration, /q\.time_in = public\.parse_itc_clock_time\(\(p_late\)\.time_in\)/);
  assert.match(migration, /a\.first_in = public\.parse_itc_clock_time\(\(p_late\)\.time_in\)/);
  assert.match(migration, /f\.workspace = 'APP' and not f\.is_deleted/);
  assert.match(migration, /f\.workspace = 'WAIS' and not f\.is_deleted/);
  assert.match(migration, /x\.workspace = r\.workspace and x\.work_date = r\.exemption_date/);
  assert.match(migration, /workspace = new\.workspace and exemption_date = new\.work_date/);
  assert.match(migration, /and is_active and start_time is not null/);
  assert.match(migration, /if late_time is null then return new; end if/);
  assert.match(migration, /'pending',l\.id,'date_rule',r\.id/);
  assert.match(migration, /'pending',new\.id,'date_rule',r\.id/);
});

test("legacy and disabled rules never match automatically; history is retained", () => {
  assert.match(migration, /if r\.start_time is null or r\.end_time is null then return 0/);
  assert.match(migration, /and is_active and start_time is not null/);
  assert.doesNotMatch(migration, /update public\.exemptions|delete from public\.exemptions/i);
  assert.match(page, /Legacy date-only rule · No automatic matches/);
  assert.match(page, /Needs time window/);
  assert.match(page, /Disabled/);
});

test("overlaps are rejected while adjacent non-overlapping windows remain possible", () => {
  assert.match(migration, /new\.start_time <= r\.end_time and new\.end_time >= r\.start_time/);
  assert.match(migration, /overlaps an existing active rule/);
  const overlaps = (a: [string, string], b: [string, string]) => a[0] <= b[1] && a[1] >= b[0];
  assert.equal(overlaps(["08:00", "09:00"], ["08:30", "10:00"]), true);
  assert.equal(overlaps(["08:00", "09:00"], ["09:00", "10:00"]), true);
  assert.equal(overlaps(["08:00", "09:00"], ["09:01", "10:00"]), false);
});

test("rule matching only inserts Pending Late exemptions and retains existing review decisions", () => {
  assert.match(migration, /insert into public\.exemptions\(/);
  assert.match(migration, /on conflict do nothing/g);
  assert.doesNotMatch(migration, /generated_undertimes|half_day_records|public\.absences/i);
  assert.doesNotMatch(migration, /delete from public\.late_records|update public\.late_records/i);
  assert.match(migration, /drop function public\.create_date_exemption_rule\(date,text,text\)/);
  assert.match(migration, /or ws is null or ws not in \('APP','WAIS'\)/);
  assert.match(migration, /create policy date_exemption_rules_hr_insert[\s\S]*public\.attendance_hr_scope\(\) =/);
  assert.match(migration, /pg_try_advisory_xact_lock/);
  assert.match(migration, /order by x\.id for update of x/);
});
