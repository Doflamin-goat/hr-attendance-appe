import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { filterUploadedHistory, paginateUploadedHistory, sortUploadedHistory } from "../src/utils/fileHistory.ts";

test("file history sorts by upload timestamp and filters the full list by filename, year, and month", () => {
  const files = [
    { id: "older", fileName: "Attendance-January.xlsx", uploadedAt: "2026-01-08T08:00:00Z" },
    { id: "newer", fileName: "Attendance-February.xlsx", uploadedAt: "2026-02-09T08:00:00Z" },
    { id: "newest", fileName: "Attendance-February-final.xlsx", uploadedAt: "2026-02-10T08:00:00Z" },
  ];
  const sorted = sortUploadedHistory(files);
  assert.deepEqual(sorted.map((file) => file.id), ["newest", "newer", "older"]);
  assert.deepEqual(filterUploadedHistory(sorted, "FINAL", "2026", "2026-02").map((file) => file.id), ["newest"]);
  assert.equal(filterUploadedHistory(sorted, "", "2026", "all").length, 3);
});

test("full file history paginates ten records without changing the source list", () => {
  const files = Array.from({ length: 23 }, (_, index) => ({ id: String(index), fileName: `file-${index}`, uploadedAt: "2026-01-01T00:00:00Z" }));
  assert.equal(paginateUploadedHistory(files, 1).length, 10);
  assert.equal(paginateUploadedHistory(files, 2).length, 10);
  assert.deepEqual(paginateUploadedHistory(files, 3).map((file) => file.id), ["20", "21", "22"]);
  assert.equal(files.length, 23);
});

test("Dashboard keeps five-row preview and places clear-all in the full-history modal", () => {
  const dashboard = readFileSync(new URL("../src/pages/Dashboard.tsx", import.meta.url), "utf8");
  assert.match(dashboard, /uploadedRows\.slice\(0, 5\)/);
  assert.match(dashboard, /View All History/);
  assert.match(dashboard, /<ServiceModal hideHeaderDivider title="Complete File History"/);
  assert.doesNotMatch(dashboard.slice(dashboard.indexOf("showFileHistory &&"), dashboard.indexOf("{showPendingMemoModal &&")), /compactContent/);
  assert.equal((dashboard.match(/bg-surface px-3 text-sm font-normal text-slate-900/g) ?? []).length, 1);
  assert.match(dashboard, /font-normal text-slate-900">{filteredUploadedRows.length} matching records/);
  assert.match(dashboard, /Clear All History/);
  const historyCard = dashboard.slice(dashboard.indexOf('title="File History"'), dashboard.indexOf('title="Complete File History"'));
  assert.doesNotMatch(historyCard, /Clear All History/);
  assert.ok(dashboard.includes('setConfirmState({ kind: "delete-file"'));
  assert.ok(dashboard.includes('setConfirmState({ kind: "clear-all" })'));
  assert.match(dashboard, /row.generated || ""/);
});
