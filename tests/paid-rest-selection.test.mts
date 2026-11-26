import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { paidRestSelection } from "../src/utils/paidRestSelection.ts";

const page = readFileSync(new URL("../src/pages/PaidRest.tsx", import.meta.url), "utf8");

test("only explicitly selected Service employees enter the grant payload", () => {
  const assigned = ["employee-a", "employee-b", "employee-c"];
  const selected = paidRestSelection(assigned, ["employee-a", "employee-c"]);
  assert.deepEqual(selected, ["employee-a", "employee-c"]);
  assert.ok(!selected.includes("employee-b"));
  assert.notStrictEqual(selected, assigned);
});

test("empty, duplicate, and unassigned employee selections are rejected", () => {
  assert.throws(() => paidRestSelection(["employee-a"], []), /at least one/);
  assert.throws(() => paidRestSelection(["employee-a"], ["employee-a", "employee-a"]), /assigned Service/);
  assert.throws(() => paidRestSelection(["employee-a"], ["employee-b"]), /assigned Service/);
});

test("new Service selection begins unchecked and requires confirmation before RPC", () => {
  assert.match(page, /setForm\(\{ serviceId: id, employeeIds: \[\]/);
  assert.match(page, /setForm\(\{ serviceId: "", employeeIds: \[\]/);
  assert.match(page, /checked=\{form\.employeeIds\.includes\(id\)\}/);
  assert.match(page, /onClick=\{requestSave\}/);
  assert.match(page, /title=\{pendingSave\?\.editingId \? "Confirm Paid Rest update" : "Confirm Paid Rest employees"\}/);
  assert.match(page, /createPaidRestRecords\(pendingSave\.serviceId, employeeIds,/);
  assert.doesNotMatch(page, /createPaidRestRecords\([^\n]*selectedService\.employeeIds/);
});

test("New and Edit Paid Rest render in the shared modal, not in the records page", () => {
  assert.match(page, /form && canManage && <ServiceModal title=\{form\.editingId \? "Edit Paid Rest" : "New Paid Rest"\}/);
  assert.doesNotMatch(page, /form && canManage && <Card/);
  assert.match(page, /disabled=\{loading \|\| Boolean\(loadError\)\} onClick=\{\(\) => \{ setForm\(\{ serviceId: "", employeeIds: \[\]/);
  assert.match(page, /editingId: first\.id/);
  assert.match(page, /setForm\(\{ serviceId: first\.serviceEventId, employeeIds: members\.map/);
  assert.match(page, /setPendingSave\(null\); setForm\(null\); setFormError\(""\); setServiceOptionsOpen\(false\)/);
  assert.match(page, /suspendEscape=\{Boolean\(pendingSave\)\}/);
  assert.match(page, /confirmLabel=\{pendingSave\?\.editingId \? "Confirm Update" : "Confirm Paid Rest"\}/);
});

test("existing Paid Rest save logic closes the modal and refreshes on success", () => {
  assert.match(page, /if \(pendingSave\.editingId\) await updatePaidRestRecord\(/);
  assert.match(page, /else await createPaidRestRecords\(/);
  assert.match(page, /setPendingSave\(null\); setForm\(null\);[\s\S]*?await refresh\(\)/);
  assert.match(page, /onClick=\{requestSave\}>Save Paid Rest/);
});
