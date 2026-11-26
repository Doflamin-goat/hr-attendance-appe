import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const context = readFileSync(new URL("../src/context/AttendanceContext.tsx", import.meta.url), "utf8");
const service = readFileSync(new URL("../src/services/attendanceService.ts", import.meta.url), "utf8");

test("APP generated Half-Day retains original time-in and exact upload identity", () => {
  assert.match(context, /sourceTimeIn: `\$\{String\(hours\).*?String\(seconds\).*?`/);
  assert.match(service, /p_half_days: generatedHalfDays\.map[\s\S]*?sourceTimeIn: record\.sourceTimeIn/);
  assert.match(service, /p_upload_id: uploadRequestId/);
});

test("APP retains matched on-time punches for Paid Rest reconciliation before generated records", () => {
  assert.match(context, /if \(matchedEmployeeId\) \{\s*parsedItcPunches\.push/);
  assert.match(context, /parsedGeneratedHalfDays\.length === 0 && parsedItcPunches\.length === 0/);
  assert.match(context, /saveUploadedAttendanceFile\([\s\S]*?file,\s*parsedItcPunches/);
  assert.match(service, /supabase\.rpc\("save_itc_attendance_upload",[\s\S]*?p_punches: itcPunches/);
  assert.match(service, /if \(workspace === "APP"\) \{[\s\S]*?return rowId\(data\);\s*\}/);
});

test("each APP upload deduplicates its own Late and Undertime rows without discarding newer-source exceptions", () => {
  const importBlock = context.slice(context.indexOf("const parsedLateRecords:"), context.indexOf("await saveUploadedAttendanceFile("));
  assert.match(importBlock, /const newFileLateKeys = new Set<string>\(\)/);
  assert.match(importBlock, /const newFileUndertimeKeys = new Set<string>\(\)/);
  assert.match(importBlock, /if \(!newFileLateKeys\.has\(recordKey\)\) \{\s*newFileLateKeys\.add\(recordKey\)/);
  assert.match(importBlock, /if \(!newFileUndertimeKeys\.has\(recordKey\)\) \{\s*newFileUndertimeKeys\.add\(recordKey\)/);
  assert.doesNotMatch(importBlock, /uploadedFiles\.flatMap/);
  assert.match(importBlock, /sourceFileId: newFileId/);
  assert.match(importBlock, /parsedItcPunches\.push/);
});
