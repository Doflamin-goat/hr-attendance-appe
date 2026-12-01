import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canonicalizeEmployeePhone, employeePhoneForEditor, formatEmployeePhone, prepareEmployeePhoneInput } from "../src/utils/employeePhone.ts";

test("Philippine mobile input variants normalize and format canonically", () => {
  for (const input of ["09123456789", "9123456789", "+639123456789", "+63 09 123 456 789", "+63 63 9123456789"]) {
    assert.deepEqual(canonicalizeEmployeePhone(input), { value: "+639123456789", error: null });
    assert.equal(formatEmployeePhone(input), "+63 912 345 6789");
  }
});

test("phone editor strips the fixed prefix from existing Philippine mobile numbers", () => {
  assert.deepEqual(employeePhoneForEditor("09123456789"), { value: "912 345 6789", showPhilippinePrefix: true });
  assert.deepEqual(prepareEmployeePhoneInput("+63 09 123 456 789"), { value: "912 345 6789", showPhilippinePrefix: true });
  assert.deepEqual(canonicalizeEmployeePhone("+63"), { value: null, error: null });
  assert.deepEqual(canonicalizeEmployeePhone(""), { value: null, error: null });
});

test("invalid Philippine mobile candidates are rejected while other numbers are preserved", () => {
  assert.ok(canonicalizeEmployeePhone("0912345").error);
  assert.deepEqual(canonicalizeEmployeePhone("+14155552671"), { value: "+14155552671", error: null });
  assert.deepEqual(canonicalizeEmployeePhone("02-8123-4567"), { value: "02-8123-4567", error: null });
});

test("employee form and profile use shared phone formatting", () => {
  const form = readFileSync(new URL("../src/components/employees/EmployeeFormModal.tsx", import.meta.url), "utf8");
  const profile = readFileSync(new URL("../src/pages/EmployeeProfilePage.tsx", import.meta.url), "utf8");
  assert.match(form, /\+63/);
  assert.match(form, /canonicalizeEmployeePhone\(form\.phone\)/);
  assert.match(profile, /formatEmployeePhone\(employee\.phone\)/);
});
