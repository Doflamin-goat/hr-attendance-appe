import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
test("shared inputs render one theme-aware red required mark and remove redundant label suffixes", () => {
  const field = source("components/ui/FieldLabel.tsx");
  assert.match(field, /required && <span aria-hidden="true" className="ml-1 text-danger-600">\*<\/span>/);
  for (const component of ["Input", "Textarea", "Select", "SearchableCombobox"]) {
    const file = source(`components/ui/${component}.tsx`);
    assert.match(file, /<FieldLabel/);
    assert.match(file, /label\.replace\(/);
  }
});
test("Suspension requires only specified fields and keeps memo reference optional", () => {
  const page = source("pages/Suspension.tsx");
  for (const label of ["Employee", "Suspension Schedule", "Suspension Start", "Suspension End", "Reason for Suspension", "Offense", "Authorized By", "Approved By"]) assert.ok(page.includes(label), label);
  assert.match(page, /<FieldLabel htmlFor="suspension-memo" className="mb-1">Memo Reference No\.<\/FieldLabel>/);
  assert.doesNotMatch(page, /Memo Reference No\. \(Optional\)/);
  assert.match(page, /ServiceAuthorizationCombobox label="Authorized By" required/);
  assert.match(page, /ServiceAuthorizationCombobox label="Approved By" required/);
});
test("Calendar conditional time labels and account password fields show required marks", () => {
  const calendar = source("pages/Calendar.tsx");
  assert.match(calendar, /!form\.allDay&&<>.*Start Time <span aria-hidden="true" className="text-danger-600">\*<\/span>/);
  assert.match(source("pages/LoginPage.tsx"), /label="Password"\s+required/);
  assert.match(source("pages/ResetPasswordPage.tsx"), /New password <span aria-hidden="true" className="text-danger-600">\*<\/span>/);
});
