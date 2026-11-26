import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calculateLeaveDuration, leaveBucketTotals, LEAVE_NORMALIZED_DAY_UNITS } from "../src/utils/leaveRules.ts";

const weekday = { leaveDate: "2026-11-25", startTime: "08:00", endTime: "17:00", durationMinutes: 480 };
const saturday = { leaveDate: "2026-11-28", startTime: "07:00", endTime: "15:15", durationMinutes: 495 };

test("legacy weekday and Saturday SIL requests reserve exactly two days, without reducing approved remaining", () => {
  const records = [
    { ...weekday, leaveType: "SIL" as const, status: "pending" as const },
    { ...saturday, leaveType: "SIL" as const, status: "pending" as const },
  ];
  const pending = leaveBucketTotals(records, 2026, "SIL", 0, null);
  assert.equal(pending.pendingUnits, 2 * LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(pending.remainingUnits, 5 * LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(pending.availableUnits, 3 * LEAVE_NORMALIZED_DAY_UNITS);
  const approved = leaveBucketTotals(records.map((row) => ({ ...row, status: "approved" as const })), 2026, "SIL", 0, null);
  assert.equal(approved.remainingUnits, 3 * LEAVE_NORMALIZED_DAY_UNITS);
});

test("SIL and VL approval and pending reservation stay independent", () => {
  const records = [
    { ...weekday, leaveType: "SIL" as const, status: "approved" as const },
    { ...saturday, leaveType: "VL" as const, status: "pending" as const },
  ];
  const sil = leaveBucketTotals(records, 2026, "SIL", 0, null);
  const vl = leaveBucketTotals(records, 2026, "VL", 0, 8 * LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(sil.remainingUnits, 4 * LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(sil.pendingUnits, 0);
  assert.equal(vl.remainingUnits, 8 * LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(vl.availableUnits, 7 * LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(leaveBucketTotals(records.map((row) => ({ ...row, status: "rejected" as const })), 2026, "VL", 0, 8 * LEAVE_NORMALIZED_DAY_UNITS).availableUnits, 8 * LEAVE_NORMALIZED_DAY_UNITS);
});

test("VL zero balance differs from no entitlement", () => {
  assert.equal(leaveBucketTotals([], 2026, "VL", 0, null).entitled, false);
  const empty = leaveBucketTotals([], 2026, "VL", 0, 0);
  assert.equal(empty.entitled, true);
  assert.equal(empty.remainingUnits, 0);
});

test("rejected and cancelled requests release only their own reservation", () => {
  const records = [
    { ...weekday, leaveType: "SIL" as const, status: "cancelled" as const },
    { ...saturday, leaveType: "VL" as const, status: "rejected" as const },
  ];
  assert.equal(leaveBucketTotals(records, 2026, "SIL", 0, null).availableUnits, 5 * LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(leaveBucketTotals(records, 2026, "VL", 0, LEAVE_NORMALIZED_DAY_UNITS).availableUnits, LEAVE_NORMALIZED_DAY_UNITS);
});

test("Saturday partial duration retains existing break deductions", () => {
  assert.equal(calculateLeaveDuration("2026-11-28", "07:00", "15:15").minutes, 450);
  assert.equal(calculateLeaveDuration("2026-11-28", "07:00", "10:00").minutes, 165);
});

test("new Absence guards cover active Leave in the same workspace and matching period", () => {
  const sql = readFileSync(new URL("../supabase/migrations/075_sil_vl_leave_absence_protection.sql", import.meta.url), "utf8");
  assert.match(sql, /l\.workspace=new\.workspace/);
  assert.match(sql, /l\.status in \('pending','approved'\)/);
  assert.match(sql, /l\.start_time < period_end and l\.end_time > period_start/);
  assert.match(sql, /trigger aa_leave_absence_guard before insert or update on public\.absences/);
  assert.match(sql, /trigger aa_leave_half_day_guard before insert or update on public\.half_day_records/);
  assert.match(sql, /return null;[\s\S]*raise exception 'Cannot create Absence for/);
});

test("WAIS Service restore skips only generated rows overlapping active Leave", () => {
  const sql = readFileSync(new URL("../supabase/migrations/075_sil_vl_leave_absence_protection.sql", import.meta.url), "utf8");
  const guard = sql.slice(sql.indexOf("create or replace function public.leave_absence_guard("), sql.indexOf("drop trigger if exists aa_leave_absence_guard"));
  assert.match(guard, /new.workspace='WAIS'[\s\S]*?tg_table_name='absences' and new.source_type='system_generated'/);
  assert.match(guard, /tg_table_name='half_day_records' and new.source_type in \('attendance_upload','system_generated'\)/);
  assert.match(guard, /lock_undertime_identity\('WAIS',new.employee_id,new.work_date\);[\s\S]*?e.workspace=new.workspace for update;[\s\S]*?select \* into covered/);
  assert.doesNotMatch(guard.slice(0, guard.indexOf("lock_undertime_identity('WAIS'")), /for update;/);
  const service = sql.slice(sql.indexOf("create or replace function public.reconcile_main_service_day("));
  const decision = service.slice(service.indexOf("if not covered and tracked"), service.indexOf("-- Effective checkout"));
  assert.match(service, /lock_undertime_identity\('WAIS',p_employee,p_date\);[\s\S]*?e\.workspace='WAIS'[\s\S]*?e\.hr_scope='MAIN' for update;[\s\S]*?should_restore:=not exists\(/);
  assert.match(decision, /should_restore:=not manual_exists and source_active/);
  assert.match(decision, /if should_restore and r\.kind in \('absence','half_day'\) then/);
  assert.match(decision, /l\.employee_id=p_employee and l\.workspace='WAIS'/);
  assert.match(decision, /l\.status in \('pending','approved'\)[\s\S]*?not l\.is_deleted/);
  assert.match(decision, /l\.start_time < case when r\.kind='half_day'[\s\S]*?scheduled_end/);
  assert.match(decision, /l\.end_time > case when r\.kind='half_day'[\s\S]*?scheduled_start/);
  assert.ok(decision.indexOf("should_restore:=not exists(") < decision.indexOf("update public.%I set is_deleted=false"));
  assert.ok(decision.indexOf("update public.%I set is_deleted=false") < decision.indexOf("'service_restore'"));
  assert.match(service, /when 'absence' then exists\(select 1 from public\.absences m[\s\S]*?m\.source_type='manual'/);
});
