import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { leaveBucketTotals, LEAVE_NORMALIZED_DAY_UNITS } from "../src/utils/leaveRules.ts";
import { aggregateServiceAnalytics } from "../src/utils/serviceAnalytics.ts";
import type { ServiceEvent } from "../src/services/serviceService.ts";

const exporter = readFileSync(new URL("../src/utils/comprehensiveReport.ts", import.meta.url), "utf8");
const context = readFileSync(new URL("../src/context/AttendanceContext.tsx", import.meta.url), "utf8");

test("export contains exactly the two original reports and two composite reports", () => {
  assert.match(exporter, /compositeReportSheetNames = \["Leave Report", "Service Report"\]/);
  assert.ok(context.indexOf('workbook.addWorksheet("Late Summary")') < context.indexOf('workbook.addWorksheet("Absence & Undertime")'));
  assert.ok(context.indexOf('workbook.addWorksheet("Absence & Undertime")') < context.indexOf("await appendComprehensiveReport(workbook"));
  assert.match(exporter, /getWorksheet\("Absence & Undertime"\)/);
  assert.doesNotMatch(exporter, /addWorksheet\("(?:Half-Day|Leave Balances|Leave History|Exemptions|Service History|Service Analytics|Paid Rest)"\)/);
  assert.match(exporter, /addCompositeSheet\(workbook, compositeReportSheetNames\[0\]/);
  assert.match(exporter, /addCompositeSheet\(workbook, compositeReportSheetNames\[1\]/);
  assert.match(context, /SYSTEM UNDERTIME BY HR/);
  assert.match(context, /MANUAL UNDERTIME BY HR/);
  assert.doesNotMatch(exporter, /addWorksheet\("(?:Executive Summary|Attendance|Late|Undertime|Absences)"\)/);
});

test("combined report sections use the master report header, scope subtitle, and blue table styling", () => {
  assert.match(exporter, /WATTS APP HR ATTENDANCE REPORT/);
  assert.match(exporter, /Report Scope/);
  assert.match(exporter, /FF2455A4/);
  assert.match(exporter, /fitToWidth: 1/);
});

test("combined worksheets retain their required section order", () => {
  for (const section of ["Half-Day Summary", "Half-Day Records", "Exemption Summary", "Exemption Records", "Date-based Exemption Rules", "Employee Leave Balances", "Leave History", "Service Summary Counters", "Most Active Service Employees", "Most Serviced Clients", "Service Distribution by Province", "Service History", "Paid Rest Summary", "Paid Rest Records"]) {
    assert.ok(exporter.includes(section));
  }
  assert.ok(exporter.indexOf('"Half-Day Summary"') < exporter.indexOf('"Half-Day Records"'));
  assert.doesNotMatch(exporter, /SIL\/VL Summary Counters/);
  assert.ok(exporter.indexOf("Employee Leave Balances") < exporter.indexOf("Leave History"));
  assert.ok(exporter.indexOf('"Service Summary Counters"') < exporter.indexOf('"Most Active Service Employees"'));
  assert.ok(exporter.indexOf('"Service History"') < exporter.indexOf('"Paid Rest Summary"'));
});

test("section bands and counter fills stop at the used report columns", () => {
  assert.match(exporter, /const usedColumns = Math\.min\(columnCount, Math\.max\(headers\.length, counters\.length, 2\)\)/);
  const lateExemptions = context.slice(context.indexOf('"EXEMPTIONS BY HR"') - 100, context.indexOf('"EXEMPTIONS BY HR"'));
  assert.match(lateExemptions, /\n\s+3,\s*$/);
});

test("numeric report cells are horizontally centered", () => {
  assert.match(exporter, /typeof cell\.value === "number" \? \{ horizontal: "center" as const \}/);
});

test("report balance calculation keeps SIL pending separate and VL entitlement optional", () => {
  const request = { leaveDate: "2026-11-28", startTime: "07:00", endTime: "15:15", durationMinutes: 495, status: "pending" as const, leaveType: "SIL" as const };
  const sil = leaveBucketTotals([request], 2026, "SIL", 0, null);
  const vl = leaveBucketTotals([request], 2026, "VL", 0, null);
  assert.equal(sil.pendingUnits, LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(sil.remainingUnits, 5 * LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(vl.entitled, false);
  assert.match(exporter, /listLeaveRequests\(workspace\)/);
  assert.match(exporter, /leaveBucketTotals\(own, balanceYear/);
});

test("completed Service rankings count each Service once and retain separate active grants", () => {
  const base = { workspace: "APP", serviceRef: "SR-0001", serviceStart: "2026-11-26T00:00:00Z", serviceEnd: null, client: "Client A", location: "Tagaytay", purpose: "Service", remarks: "", requestedBy: "", authorizedBy: "", approvedBy: "", createdAt: "", updatedAt: "" };
  const services = [{ ...base, id: "one", status: "completed", employeeIds: ["employee-a", "employee-b"] }, { ...base, id: "two", status: "in_service", employeeIds: ["employee-a"] }] as ServiceEvent[];
  const result = aggregateServiceAnalytics(services);
  assert.equal(result.total, 2);
  assert.equal(result.completed, 1);
  assert.equal(result.employees.find(item => item.key === "employee-a")?.count, 1);
  assert.equal(result.clients[0].count, 1);
  assert.match(exporter, /periodPaidRest\.filter\(item => item\.status === "active"\)/);
});
