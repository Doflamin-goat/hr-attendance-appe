import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addAuthorizationName, emptyAuthorizationNamePreferences, hideAuthorizationName, rememberAuthorizationNames, serviceAuthorizationSuggestions } from "../src/utils/serviceAuthorizationNames.ts";

test("Service authorization suggestions are shared and deduplicated by case and spacing", () => {
  const preferences = addAuthorizationName(emptyAuthorizationNamePreferences(), "  Maria   Santos ");
  const names = serviceAuthorizationSuggestions(["maria santos", "Juan Cruz"], preferences);
  assert.equal(names.length, 2);
  assert.equal(names.some((name) => name.toLowerCase() === "maria santos"), true);
});

test("removing a suggestion does not change historical Service record names", () => {
  const recordNames = ["Maria Santos"];
  const preferences = hideAuthorizationName(emptyAuthorizationNamePreferences(), "  MARIA  SANTOS ");
  assert.deepEqual(serviceAuthorizationSuggestions(recordNames, preferences), []);
  assert.deepEqual(recordNames, ["Maria Santos"]);
  assert.deepEqual(serviceAuthorizationSuggestions(recordNames, rememberAuthorizationNames(preferences, recordNames)), []);
  assert.deepEqual(serviceAuthorizationSuggestions(recordNames, addAuthorizationName(preferences, "Maria Santos")), ["Maria Santos"]);
});

test("Service form and records keep the authorization fields and existing actions", () => {
  const page = readFileSync(new URL("../src/pages/Service.tsx", import.meta.url), "utf8");
  for (const field of ["requestedBy", "authorizedBy", "approvedBy"]) {
    assert.match(page, new RegExp(`displayOptionalValue\\(event\\.${field}\\)`));
    assert.match(page, new RegExp(`form\\[field\\]`));
  }
  assert.match(page, /ServiceAuthorizationCombobox/);
  assert.match(page, /Employees In Service/);
  assert.match(page, /onClick=\{\(\) => startEdit\(event\)\}/);
  assert.match(page, /onClick=\{\(\) => void close\(event\)\}/);
  assert.match(page, /setDeleteTarget\(event\)/);
});
