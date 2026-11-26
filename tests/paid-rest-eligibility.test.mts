import test from "node:test";
import assert from "node:assert/strict";
import { eligiblePaidRestDate, paidRestPeriod } from "../src/utils/paidRestEligibility.ts";
const event = (end: string, start = "2026-11-20T10:00:00Z", status = "completed") => ({ serviceStart: start, serviceEnd: end, status });

test("overnight eligibility uses Manila dates and accepts Saturday before 08:00", () => {
  assert.equal(eligiblePaidRestDate(event("2026-11-20T23:59:59.999Z")), "2026-11-21");
  assert.equal(eligiblePaidRestDate(event("2026-11-21T00:00:00Z")), null);
  assert.equal(eligiblePaidRestDate(event("2026-11-20T16:00:00Z")), "2026-11-21");
});
test("Sunday, same-day, unfinished, reversed and invalid Services do not qualify", () => {
  assert.equal(eligiblePaidRestDate(event("2026-11-21T23:00:00Z")), null);
  assert.equal(eligiblePaidRestDate(event("2026-11-20T23:00:00Z", "2026-11-20T17:00:00Z")), null);
  assert.equal(eligiblePaidRestDate(event("2026-11-20T23:00:00Z", undefined, "in_service")), null);
  assert.equal(eligiblePaidRestDate(event("2026-11-20T23:00:00Z", undefined, "cancelled")), null);
  assert.equal(eligiblePaidRestDate(event("2026-11-20T09:00:00Z")), null);
  assert.equal(eligiblePaidRestDate(event("invalid")), null);
  assert.equal(eligiblePaidRestDate({ ...event("2026-11-20T23:00:00Z"), serviceEnd: null }), null);
});
test("weekday and Saturday periods match the confirmed morning schedule", () => {
  assert.equal(eligiblePaidRestDate(event("2026-11-19T23:00:00Z", "2026-11-19T10:00:00Z")), "2026-11-20");
  assert.equal(paidRestPeriod("2026-11-20"), "Morning (08:00-12:00)");
  assert.equal(paidRestPeriod("2026-11-21"), "Morning (07:00-11:15)");
  assert.equal(paidRestPeriod("2026-11-22"), "Not eligible (Sunday)");
});
