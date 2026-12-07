import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { displayAttendanceCount, displayOptionalValue } from "../src/utils/displayValues.ts";

test("optional empty and dash-only values render blank", () => {
  for (const value of [null, undefined, "", "  ", "-", "\u2013", "\u2014"]) {
    assert.equal(displayOptionalValue(value), "");
  }
});

test("meaningful text, identifiers, and range separators remain intact", () => {
  assert.equal(displayOptionalValue("Not recorded"), "Not recorded");
  assert.equal(displayOptionalValue("SR-0005"), "SR-0005");
  assert.equal(displayOptionalValue("8:00 AM – 9:00 AM"), "8:00 AM – 9:00 AM");
});

test("record counts hide zero while preserving nonzero values", () => {
  assert.equal(displayAttendanceCount(0), "");
  assert.equal(displayAttendanceCount(null), "");
  assert.equal(displayAttendanceCount(7), 7);
});

test("display formatters are used only at presentation call sites", () => {
  const employees = readFileSync(new URL("../src/pages/EmployeesPage.tsx", import.meta.url), "utf8");
  const service = readFileSync(new URL("../src/pages/Service.tsx", import.meta.url), "utf8");
  const report = readFileSync(new URL("../src/utils/comprehensiveReport.ts", import.meta.url), "utf8");
  assert.match(employees, /segment\.count \? unifiedAdmin \? <><HeadcountValue value=\{segment\.percentage\} animate=\{preferences\.animations\} \/>%<\/> : `\$\{segment\.percentage\}%` : ""/);
  assert.match(service, /displayOptionalValue\(event\.requestedBy\)/);
  assert.doesNotMatch(report, /displayOptionalValue|displayAttendanceCount/);
});
