import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { operationError } from "../src/utils/operationFeedback.ts";

test("pending and approved SIL conflicts identify the date and safe next action", () => {
  for (const status of ["pending", "approved"]) {
    const result = operationError({ message: `Cannot create Absence for Cababat, Chesterson on 2026-11-05. A ${status} SIL Leave already covers this period.` }, "save this Absence");
    assert.match(result, new RegExp(`${status} SIL Leave`));
    assert.match(result, /2026-11-05/);
    assert.match(result, /Review the Leave record/);
    assert.doesNotMatch(result, /Cababat/);
  }
});

test("unexpected and authorization errors do not reveal database internals", () => {
  const denied = operationError({ code: "42501", message: "permission denied for public.absences" }, "save this Absence");
  assert.match(denied, /office access/);
  assert.doesNotMatch(denied, /public\./);
  const unknown = operationError({ message: "SQL detail: internal trigger x failed" }, "save this Absence");
  assert.match(unknown, /Refresh the page/);
  assert.doesNotMatch(unknown, /SQL|trigger/);
  assert.match(operationError({ code: "23505", message: "duplicate key violates private_index" }, "save"), /record with these details already exists/);
  assert.match(operationError({ code: "23503", message: "foreign key private_table" }, "save"), /related record is no longer available/);
});

test("Suspension cancellation feedback keeps historical correction separate", () => {
  assert.match(operationError(new Error("No upcoming dates to cancel"), "cancel this Suspension"), /Served dates require the authorized correction workflow/);
  assert.match(operationError(new Error("Suspension impact changed; review again"), "restore this Suspension"), /Refresh the preview/);
});

test("Leave and employee-scope conflicts identify the record type and next action", () => {
  assert.match(operationError(new Error("Existing Absence conflicts with this Leave; HR review required"), "submit Leave"), /Review the Absence with HR/);
  assert.match(operationError(new Error("Absence employee and workspace do not match"), "save this Absence"), /Choose an active employee from the current office/);
});

test("Suspension and Leave confirmation paths use application dialogs", () => {
  const suspension = readFileSync(new URL("../src/pages/Suspension.tsx", import.meta.url), "utf8");
  const recycle = readFileSync(new URL("../src/pages/RecycleBin.tsx", import.meta.url), "utf8");
  const leave = readFileSync(new URL("../src/components/leave/LeaveRegistry.tsx", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../src/pages/SettingsPage.tsx", import.meta.url), "utf8");
  const nameSuggestions = readFileSync(new URL("../src/components/ui/ServiceAuthorizationCombobox.tsx", import.meta.url), "utf8");
  for (const page of [suspension, recycle, leave, settings, nameSuggestions]) assert.doesNotMatch(page, /window\.(?:prompt|confirm|alert)\(/);
  assert.match(suspension, /!record\.dates\.some\(item => item\.state === "effective"/);
  assert.match(suspension, /<ConfirmModal open=\{!!recoveryAction\?\.summary\}/);
  assert.match(recycle, /suspensionRestoreImpact\(suspensionRestore\.row\.id\)/);
});
