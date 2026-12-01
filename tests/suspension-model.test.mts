import test from "node:test";
import assert from "node:assert/strict";
import { offenseLabel, scheduledSuspensionDay, suspensionDates, suspensionStatus, validSuspensionDate } from "../src/utils/suspensionModel.ts";

test("continuous and single-day suspension count scheduled days, including Saturday", () => {
  assert.deepEqual(suspensionDates("range", "2026-11-20", "2026-11-23", []), ["2026-11-20", "2026-11-21", "2026-11-23"]);
  assert.deepEqual(suspensionDates("range", "2026-11-17", "2026-11-17", []), ["2026-11-17"]);
  assert.equal(scheduledSuspensionDay("2026-11-22"), false);
  assert.throws(() => suspensionDates("range", "2026-11-23", "2026-11-20", []));
  assert.throws(() => suspensionDates("range", "2026-11-22", "2026-11-22", []));
});
test("multiple dates preserve only selected working days across months and years", () => {
  assert.deepEqual(suspensionDates("multiple", "", "", ["2027-01-04", "2026-11-28", "2026-12-01"]), ["2026-11-28", "2026-12-01", "2027-01-04"]);
  assert.throws(() => suspensionDates("multiple", "", "", ["2026-11-17", "2026-11-17"]));
  assert.throws(() => suspensionDates("multiple", "", "", ["2026-11-22"]));
  assert.throws(() => suspensionDates("multiple", "", "", [""]));
  assert.equal(validSuspensionDate("2026-02-30"), false);
});
test("status follows actual Philippine dates, including gaps and midnight", () => {
  const dates = ["2026-11-17", "2026-11-20"];
  const at = (value: string) => new Date(value);
  assert.equal(suspensionStatus(dates, false, at("2026-11-16T15:59:59Z")), "Upcoming");
  assert.equal(suspensionStatus(dates, false, at("2026-11-16T16:00:00Z")), "Active");
  assert.equal(suspensionStatus(dates, false, at("2026-11-18T00:00:00Z")), "In Progress");
  assert.equal(suspensionStatus(dates, false, at("2026-11-19T16:00:00Z")), "Active");
  assert.equal(suspensionStatus(dates, false, at("2026-11-20T16:00:00Z")), "Completed");
  assert.equal(suspensionStatus(dates, true), "Cancelled");
  assert.equal(offenseLabel(21), "21st Offense");
});
