import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const routes = readFileSync(new URL("../src/app/routes.tsx", import.meta.url), "utf8");
const sidebar = readFileSync(new URL("../src/components/layout/RootLayout.tsx", import.meta.url), "utf8");
const paidRest = readFileSync(new URL("../src/pages/PaidRest.tsx", import.meta.url), "utf8");

test("Paid Rest uses the existing Service role guard and restricts record actions to HR", () => {
  assert.match(routes, /path: "service", element: <ProtectedRoute allowedRoles=\{\["Admin", "HR"\]\}><Service \/><\/ProtectedRoute>/);
  assert.match(routes, /path: "service\/paid-rest", element: <ProtectedRoute allowedRoles=\{\["Admin", "HR"\]\}><PaidRest \/><\/ProtectedRoute>/);
  assert.match(paidRest, /title="Paid Rest"/);
  assert.match(paidRest, /const canManage = role === "HR"/);
  assert.match(paidRest, /createPaidRestRecords/);
  assert.doesNotMatch(paidRest, /createServiceEvent|updateServiceEvent|deleteServiceEvent|awaiting configuration/);
});

test("Service submenu exposes both destinations and retains the parent access check", () => {
  assert.match(sidebar, /name: "Service", href: "\/service"[\s\S]*?roles: \["Admin", "HR"\]/);
  assert.match(sidebar, /name: "Service Records", href: "\/service"/);
  assert.match(sidebar, /name: "Paid Rest", href: "\/service\/paid-rest"/);
  assert.match(sidebar, /aria-expanded=\{isServiceOpen\}/);
  assert.match(sidebar, /inert=\{!isServiceOpen\}/);
  assert.match(sidebar, /ml-3\.5 border-l border-slate-200 px-2\.5 py-0\.5/);
});

test("HR sidebar uses shared groups while retaining role-filtered admin links", () => {
  assert.match(sidebar, /const hrNavigationGroups = \[\s*\{ label: "Overview", items: navigation\.filter\(\(item\) => \["\/", "\/employees", "\/calendar"\]/);
  assert.match(sidebar, /label: "Attendance Management", items: navigation\.filter\(\(item\) => \["\/attendance-records", "\/lates", "\/undertime", "\/half-day", "\/absences", "\/exemptions", "\/approvals", "\/absence-records"\]/);
  assert.match(sidebar, /label: "HR Management", items: navigation\.filter\(\(item\) => \["\/leave", "\/suspension"\]/);
  assert.match(sidebar, /label: "Service Management"[\s\S]*?label: "Organization"[\s\S]*?label: "System"/);
  assert.match(sidebar, /const groups = hrScope === "MAIN" \|\| \(hrScope === "ITC" && role === "HR"\) \? hrNavigationGroups : navigationGroups/);
  assert.match(sidebar, /unifiedAdmin=\{role === "Admin" && adminWorkspaces\.length > 1\}/);
  assert.match(sidebar, /\(!item\.mainOnly \|\| hasMainAccess\)/);
  assert.match(sidebar, /Attendance Records", href: "\/attendance-records"[\s\S]*?mainOnly: true/);
});
