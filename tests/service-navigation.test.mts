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
