import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { employeeCompanyDistribution, unifiedAdminCompany } from "../src/utils/employeeDirectory.ts";
import { normalizeAttendanceDate } from "../src/utils/attendanceForms.ts";
import type { Employee } from "../src/services/employeeService.ts";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Unified Admin groups WATTS APP under APP for display without changing stored values", () => {
  const employees: Array<Pick<Employee,"id"|"workspace"|"employer"|"employmentStatus"|"isDeleted">> = [
    { id: "a", workspace: "APP", employer: "WATTS APP", employmentStatus: "active", isDeleted: false },
    { id: "b", workspace: "APP", employer: "APP", employmentStatus: "active", isDeleted: false },
    { id: "c", workspace: "WAIS", employer: "WATTS APP", employmentStatus: "active", isDeleted: false },
  ];
  assert.equal(unifiedAdminCompany(employees[0]), "APP");
  assert.equal(unifiedAdminCompany(employees[2]), "APP");
  const display = employees.map(employee => ({ ...employee, employer: unifiedAdminCompany(employee) as Employee["employer"] }));
  assert.deepEqual(employeeCompanyDistribution(display).map(({name,count})=>[name,count]), [["APP",3]]);
  assert.equal(employees[0].employer, "WATTS APP");
});

test("Unified Admin office and company filters govern directory and department groups", () => {
  const directory = source("src/pages/EmployeesPage.tsx");
  const departments = source("src/pages/DepartmentsPage.tsx");
  const detail = source("src/pages/DepartmentProfilePage.tsx");
  assert.match(directory, /distributionEmployees = useMemo\(\(\) => unifiedAdmin && workspaceFilter/);
  assert.match(directory, /officeEmployees = useMemo\(\(\) => unifiedAdmin && adminOffice/);
  assert.match(departments, /visibleEmployees = useMemo\(\(\)=>unifiedAdmin \? officeEmployees\.filter/);
  assert.match(detail, /adminOffice==="all"\|\|e\.workspace===adminOffice/);
  assert.match(detail, /recordWorkspaces\.map\(scope=>listServiceEvents\(scope\)\)/);
});

test("Unified Admin profile uses verified MAIN IDs and Admin navigation hides standalone attendance", () => {
  const profile = source("src/pages/EmployeeProfilePage.tsx");
  const late = source("src/pages/LateRecords.tsx");
  const nav = source("src/components/layout/RootLayout.tsx");
  assert.match(profile, /mainDailyAttendance\.filter\(record=>record\.employeeId===employee\.id\)/);
  assert.match(profile, /Daily Attendance/);
  assert.match(profile, /Attendance Exceptions/);
  assert.match(late, /matches\.length===1 \? matches\[0\]\.id : undefined/);
  assert.match(late, /allowNameMatch=\{!unifiedAdmin\}/);
  assert.match(nav, /role === "Admin" && item\.href === "\/attendance-records"/);
});

test("Unified Admin presentation keeps office controls and verified checkout scoped", () => {
  const office = source("src/components/ui/AdminOfficeFilter.tsx");
  const dashboard = source("src/components/dashboard/UnifiedAdminDashboard.tsx");
  const profile = source("src/pages/EmployeeProfilePage.tsx");
  const late = source("src/pages/LateRecords.tsx");
  const directory = source("src/pages/EmployeesPage.tsx");
  const departments = source("src/pages/DepartmentsPage.tsx");
  const filters = source("src/components/ui/FilterPopover.tsx");
  const approvals = source("src/pages/AdminApprovals.tsx");
  const header = source("src/components/ui/PageHeader.tsx");
  assert.match(office, /<Select aria-label="HR office"/);
  assert.match(office, /w-36 shrink-0/);
  assert.doesNotMatch(office, /<span>Office<\/span>/);
  assert.doesNotMatch(dashboard, /All Companies|aria-label="Company"/);
  assert.doesNotMatch(profile, /\["Date","First In","Last Out","Status","Source"\]/);
  assert.match(profile, /"Missing Checkout"/);
  assert.match(late, /header: "Time Out"/);
  assert.equal(normalizeAttendanceDate("11/6/2026"), "2026-11-06");
  assert.match(late, /record\.workDate \|\| normalizeAttendanceDate\(record\.date\)/);
  assert.match(late, /daily\.employeeId === employeeId && daily\.workDate === workDate/);
  assert.match(late, /matches\.length === 1 && matches\[0\]\.lastOut/);
  assert.match(approvals, /offices\[0\] === "WAIS" \? "Main Office"/);
  assert.match(header, /lg:flex-nowrap/);
  const exemptions = source("src/pages/Exemptions.tsx");
  assert.match(exemptions, /employee\.workspace === adminOffice/);
  assert.match(exemptions, /!officeEmployeeOptions\.some\(\(employee\) => employee\.id === historyEmployeeId\)/);
  assert.match(exemptions, /lg:grid-cols-\[minmax\(220px,1\.5fr\)_repeat\(2,minmax\(140px,1fr\)\)\]/);
  assert.match(directory, /allAdminCompanies\.map/);
  assert.match(directory, /<HeadcountValue value=\{totalHeadcount\}/);
  assert.match(directory, /dark:bg-brand-300 dark:text-white/);
  assert.match(departments, /dark:bg-brand-300 dark:text-white/);
  assert.match(filters, /dark:border-brand-300 dark:bg-brand-300 dark:text-white/);
  assert.match(filters, /dark:border-surface dark:bg-brand-300 dark:text-white/);
});
