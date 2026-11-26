import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../src/pages/Exemptions.tsx", import.meta.url), "utf8");
const service = readFileSync(new URL("../src/services/attendanceService.ts", import.meta.url), "utf8");
const modal = readFileSync(new URL("../src/components/ServiceModal.tsx", import.meta.url), "utf8");

test("date rule form is a modal launched from a compact card", () => {
  assert.match(page, /Date-based Exemption Rules/);
  assert.match(page, /New Exemption Rule/);
  assert.match(page, /dateRuleModalOpen && <ServiceModal compact title="New Date-based Exemption Rule"/);
  assert.doesNotMatch(page, /className="mt-5 rounded-xl border border-slate-200 p-4"/);
});

test("modal has Date, Start Time, End Time and Reason only", () => {
  const modalMarkup = page.slice(page.indexOf("dateRuleModalOpen && <ServiceModal"), page.indexOf("<div className={`mx-auto grid", page.indexOf("dateRuleModalOpen && <ServiceModal")));
  for (const field of ["Date", "Start Time", "End Time", "Reason"]) assert.match(modalMarkup, new RegExp(`label="${field}"`));
  assert.doesNotMatch(modalMarkup, /Note|dateRule\.note/);
  assert.doesNotMatch(page, /Note \(optional\)|dateRule\.note|rule\.note/);
});

test("Cancel and Escape close the modal without saving", () => {
  assert.match(page, /onClick=\{closeDateRuleModal\}>Cancel/);
  assert.match(page, /const closeDateRuleModal = \(\) => \{\s*if \(dateRuleSaving\) return;\s*setDateRuleModalOpen\(false\)/);
  assert.match(modal, /event\.key === "Escape"/);
  assert.match(modal, /document\.body\.style\.overflow = "hidden"/);
  assert.match(modal, /document\.body\.style\.overflow = previousOverflow/);
});

test("successful create closes and refreshes; failure keeps values in the modal", () => {
  const saveFlow = page.slice(page.indexOf("dateRuleModalOpen && <ServiceModal"), page.indexOf("<div className={`mx-auto grid", page.indexOf("dateRuleModalOpen && <ServiceModal")));
  assert.match(saveFlow, /await createDateExemptionRule\(dateRule\)/);
  assert.match(saveFlow, /setDateRuleModalOpen\(false\)/);
  assert.match(saveFlow, /setDateRules\(await listDateExemptionRules\(workspace\)\)/);
  assert.match(saveFlow, /catch \(error\) \{\s*setDateRuleError/);
  assert.match(service, /p_note: null/);
  assert.doesNotMatch(service, /input\.note/);
});

test("required fields and ordered times gate Create; existing Disable action remains", () => {
  assert.match(page, /!dateRule\.date \|\| !dateRule\.startTime \|\| !dateRule\.endTime \|\| dateRule\.endTime <= dateRule\.startTime \|\| !dateRule\.reason\.trim\(\)/);
  assert.match(page, /disableDateExemptionRule\(rule\.id\)/);
});
