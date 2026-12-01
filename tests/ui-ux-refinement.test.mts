import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rankComboboxOptions } from "../src/utils/comboboxSearch.ts";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("employee search matches surname and given-name order without unrelated suggestions", () => {
  const names = ["Cruz, Nathaniel Philip", "Nathaniel Cruz", "Santos, Maria", "Nathaniel Reyes"].map((label) => ({ label }));
  assert.deepEqual(rankComboboxOptions(names, "cruz").map((item) => item.label), ["Cruz, Nathaniel Philip", "Nathaniel Cruz"]);
  assert.deepEqual(rankComboboxOptions(names, "NATHANIEL CRUZ").map((item) => item.label), ["Nathaniel Cruz", "Cruz, Nathaniel Philip"]);
  assert.deepEqual(rankComboboxOptions(names, "zz unknown"), []);
});

test("both Leave editors use the same employee selector and reset balances on selection", () => {
  const page = source("components/leave/LeaveRegistry.tsx");
  assert.equal((page.match(/<EmployeeFilterCombobox label="Employee Name"/g) ?? []).length, 2);
  assert.match(page, /if \(id\) beginEdit\(id\); else \{ setEditingId\(""\); setDraft\(parts\(0\)\)/);
  assert.match(page, /setVLDraft\(parts\(Math\.round\(\(totals\(id\)\.vlEntitlement/);
  assert.match(source("components/employees/EmployeeFilterCombobox.tsx"), /profilePhotoPath=.*size="sm"/);
});

test("Leave conflict warning keeps the form and identifies only known record types", () => {
  const page = source("pages/Leave.tsx");
  assert.match(page, /Existing Absence conflicts with this Leave/);
  assert.match(page, /Existing Half-Day conflicts with this Leave/);
  assert.match(page, /title="Unable to Submit Leave"/);
  assert.match(page, /form\.employeeName/);
  assert.match(page, /form\.date/);
  assert.match(page, /Understood/);
});

test("exemption summary opens filtered records with their authorized actions", () => {
  const page = source("pages/Exemptions.tsx");
  assert.match(page, /onClick=\{\(\) => setResultsStatus\(status\)\}/);
  assert.match(page, /resultExemptions = resultsStatus === "all" \? filteredExemptions/);
  assert.match(page, /resultExemptions\.map\(\(record\) =>/);
  assert.match(page, /<ServiceModal compact compactContent title=/);
  assert.doesNotMatch(page, /title="Saved Exemption Records"/);
  assert.match(page, /setEditTarget\(record\)/);
  assert.match(page, /setDeleteTarget\(/);
});

test("ITC Admin metric cards open source-backed results and include Absences", () => {
  const page = source("pages/Dashboard.tsx");
  assert.match(page, /role === "Admin" && hrScope === "ITC"/);
  for (const metric of ["employees", "lates", "absences"]) assert.match(page, new RegExp(`setMetricView\\("${metric}"\\)`));
  assert.match(page, /\(isHr \|\| interactiveAdminMetrics\) && <StatCard/);
  assert.match(page, /onClick=\{isHr \|\| interactiveAdminMetrics \? \(\) => setShowPendingMemoModal\(true\)/);
  for (const list of ["activeEmployees", "lateRecords", "absences"]) assert.match(page, new RegExp(`${list}\\.map\\(`));
  assert.match(page, /\{showPendingMemoModal && \(/);
  assert.match(page, /Pending Memo Reviews/);
  assert.doesNotMatch(page, /title="Key Metrics"/);
});

test("sidebar groups keep Late Records in Attendance Management and preserve profile styling", () => {
  const page = source("components/layout/RootLayout.tsx");
  assert.match(page, /name: "Late Records", href: "\/lates"/);
  assert.match(page, /label: "Service Management"/);
  assert.doesNotMatch(page, /item\.href !== "\/lates"/);
  assert.match(page, /aspect-square shrink-0.*rounded-full/);
  assert.match(page, /role === "Admin" \? "text-\[9px\]" : "text-xs"/);
});

test("approval cards share subtle theme-aware borders and searchable dropdown is keyboard accessible", () => {
  assert.match(source("pages/AdminApprovals.tsx"), /border border-slate-200 bg-white p-4 shadow-sm/);
  assert.match(source("components/leave/AdminLeaveApprovals.tsx"), /border border-slate-200 bg-white p-4/);
  const combo = source("components/ui/SearchableCombobox.tsx");
  assert.match(combo, /event\.key === "ArrowDown"/);
  assert.match(combo, /event\.key === "Enter"/);
  assert.match(combo, /role="listbox"/);
  assert.match(combo, /dark:bg-surface/);
});
