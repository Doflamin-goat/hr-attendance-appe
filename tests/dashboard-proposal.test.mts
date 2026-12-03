import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { employeePunctualityChange, employeePunctualityCoverage, employeePunctualitySeries, formatDashboardDate, upcomingBirthday, workforceSeries, workingWeek } from "../src/utils/dashboardInsights.ts";
import type { LateRecord, UploadedAttendanceFile } from "../src/context/AttendanceContext.tsx";
import type { Employee } from "../src/services/employeeService.ts";
import type { MainDailyAttendance } from "../src/utils/mainAttendance.ts";

const row = (workDate: string, employeeId: string | null, status: MainDailyAttendance["status"] = "complete") => ({ workDate, employeeId, status }) as MainDailyAttendance;

test("Proposal 2 is limited to APP/ITC HR and WAIS keeps its previous sections", () => {
  const dashboard = readFileSync(new URL("../src/pages/Dashboard.tsx", import.meta.url), "utf8");
  assert.match(dashboard, /isHr && workspace === "APP" && hrScope === "ITC" \? <DashboardProposalPanels/);
  assert.match(dashboard, /isHr && workspace === "WAIS" && hrScope === "MAIN" && <>/);
  assert.match(dashboard, /title="Quick Actions"/);
  assert.match(dashboard, /title="Imports & Reports"/);
  assert.match(dashboard, /title="Uploaded Attendance Files"/);
  assert.match(dashboard, /title="File History"/);
  assert.match(dashboard, /!\(isHr && workspace === "APP" && hrScope === "ITC"\) && <DashboardSection\s+eyebrow="Action Required"/);
});

test("APP panels follow the approved rows and keep one attention panel", () => {
  const panels = readFileSync(new URL("../src/components/dashboard/DashboardProposalPanels.tsx", import.meta.url), "utf8");
  const positions = ["Employee Punctuality", "{attention}", "HR Overview", "<PersonalTasks", "Recent Activity"].map((label) => panels.indexOf(label, panels.indexOf("return <div className=\"space-y-5\"")));
  assert.ok(positions.every((position) => position > 0));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  assert.doesNotMatch(panels, /Pending Approvals|Weekly Calendar/);
  assert.match(panels, /\{attention\}<section className=\{\x60\$\{card\} flex-1\x60\}><h2[^>]*>HR Overview/);
  assert.match(panels, /Upcoming Birthdays/);
  assert.match(panels, /Company Events/);
  assert.match(panels, /Quick Actions/);
  assert.doesNotMatch(panels, /id: "approvals"/);
  assert.match(panels, /grid items-stretch gap-4 xl:grid-cols-2/);
  assert.doesNotMatch(panels, /min-w-\[660px\]|overflow-x-auto|dark:text-slate-200/);
  assert.match(panels, /<PersonalTasks key=\{.*?\} accountId=/);
  assert.doesNotMatch(panels, /pendingLeaves|pendingExemptions|manualDone|memoAlerts|upcomingServices/);
});

test("APP punctuality counts unique scoped employees in the last three completed months", () => {
  const employees = [
    { id: "a", fullName: "One Person", attendanceName: "One, Person", workspace: "APP", hrScope: "ITC" },
    { id: "b", fullName: "Two Person", workspace: "APP", hrScope: "ITC" },
    { id: "c", fullName: "Three Person", workspace: "WAIS", hrScope: "MAIN" },
  ] as Employee[];
  const records = [
    { id: "s1", employeeId: "a", name: "One Person", date: "09/10/2026", workDate: "2026-09-10", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0 },
    { id: "s2", employeeId: "a", name: "One Person", date: "09/11/2026", workDate: "2026-09-11", totalSecondsLate: 120, minutesLate: 2, secondsLate: 0 },
    { id: "m1", name: "Two Person", date: "10/02/2026", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0, sourceType: "manual-entry" },
    { id: "s3", employeeId: "a", name: "One Person", date: "11/02/2026", workDate: "2026-11-02", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0 },
    { id: "d1", employeeId: "b", name: "Two Person", date: "11/03/2026", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0, isDeleted: true },
    { id: "w1", employeeId: "c", name: "Three Person", date: "11/03/2026", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0, workspace: "WAIS" },
    { id: "n1", employeeId: "b", name: "Two Person", date: "12/01/2026", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0 },
  ] as LateRecord[];
  const series = employeePunctualitySeries(records, employees, "2026-12-02");
  assert.deepEqual(series.map(item => [item.month, item.count]), [["2026-09", 1], ["2026-10", 1], ["2026-11", 1]]);
  assert.equal(employeePunctualityChange(series), 0);
});

test("APP punctuality skips ambiguous manual names and leaves missing months unavailable", () => {
  const employees = [
    { id: "a", fullName: "Same Name", workspace: "APP", hrScope: "ITC" },
    { id: "b", fullName: "Same Name", workspace: "APP", hrScope: "ITC" },
    { id: "c", fullName: "Unique Name", workspace: "APP", hrScope: "ITC" },
  ] as Employee[];
  const records = [
    { id: "ambiguous", name: "Same Name", date: "09/01/2026", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0 },
    { id: "valid", name: "Unique Name", date: "11/01/2026", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0 },
    { id: "invalid", employeeId: "c", name: "Unique Name", date: "11/32/2026", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0 },
  ] as LateRecord[];
  const series = employeePunctualitySeries(records, employees, "2026-12-02");
  assert.deepEqual(series.map(item => item.count), [null, null, 1]);
  assert.equal(employeePunctualityChange(series), null);
});

test("punctuality change compares the first displayed month with the latest", () => {
  const employees = ["a", "b", "c"].map(id => ({ id, fullName: id, workspace: "APP", hrScope: "ITC" })) as Employee[];
  const records = [
    ...["a", "b"].map((employeeId, index) => ({ id: `s${index}`, employeeId, name: employeeId, date: "09/01/2026", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0 })),
    { id: "n", employeeId: "a", name: "a", date: "11/01/2026", totalSecondsLate: 60, minutesLate: 1, secondsLate: 0 },
  ] as LateRecord[];
  const series = employeePunctualitySeries(records, employees, "2026-12-02");
  assert.deepEqual(series.map(item => item.count), [2, null, 1]);
  assert.equal(employeePunctualityChange(series), -50);
  assert.equal(employeePunctualityChange([{ ...series[0], count: 1 }, series[1], { ...series[2], count: 2 }]), 100);
});

test("punctuality distinguishes covered zero from unavailable months", () => {
  const employees = [{ id: "a", fullName: "One Person", workspace: "APP", hrScope: "ITC" }] as Employee[];
  const files = [{ id: "file", fileName: "attendance.xlsx", uploadedAt: "2026-12-01", lateRecords: [
    { id: "exempt", employeeId: "a", name: "One Person", date: "09/03/2026" },
  ], generatedUndertimes: [
    { id: "under", employeeId: "a", name: "One Person", date: "11/02/2026" },
  ] }] as UploadedAttendanceFile[];
  const coverage = employeePunctualityCoverage(files, employees);
  const series = employeePunctualitySeries([], employees, "2026-12-02", coverage);
  assert.deepEqual(series.map(item => item.count), [0, null, 0]);
  assert.equal(employeePunctualityChange(series), null);
  assert.equal(employeePunctualityChange([{ ...series[0], count: 2 }, series[1], series[2]]), -100);
});

test("attendance workforce deduplicates employee IDs and leaves uncovered months blank", () => {
  const series = workforceSeries([row("2026-11-01", "one"), row("2026-11-02", "one"), row("2026-11-02", "two", "missing_checkout"), row("2026-11-02", null), row("2026-12-01", "three", "unmatched_employee")], "2026-12-02");
  assert.equal(series.length, 12);
  assert.deepEqual(series.slice(-2).map(item => [item.month, item.count]), [["2026-11", 2], ["2026-12", null]]);
  assert.equal(series[0].count, null);
});

test("working week includes Saturday and birthday lookahead handles year boundary", () => {
  assert.deepEqual(workingWeek("2026-12-02"), ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
  assert.deepEqual(upcomingBirthday("2000-01-03", "2026-12-30"), { date: "2027-01-03", days: 4 });
  assert.equal(upcomingBirthday("2000-03-01", "2026-12-30"), null);
});

test("Dashboard task dates accept stored exemption display dates without inventing missing dates", () => {
  assert.equal(formatDashboardDate("11/26/2026"), "Nov 26, 2026");
  assert.equal(formatDashboardDate("2026-11-26"), "Nov 26, 2026");
  assert.equal(formatDashboardDate(""), "Date unavailable");
});
