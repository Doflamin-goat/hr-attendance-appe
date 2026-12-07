import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("deleted Suspensions show scoped employees in the shared table and retain scoped Restore", () => {
  const page = read("../src/pages/RecycleBin.tsx");
  assert.match(page, /item\.id === row\.employee_id && item\.workspace === row\.workspace && item\.hrScope === row\.hr_scope/);
  assert.match(page, /EmployeeAvatar[^>]+allowNameMatch=\{false\}/);
  for (const label of ["Employee", "Suspension Schedule", "Reason", "Moved to Trash", "Actions"]) {
    assert.match(page, new RegExp(`header: "${label}"`));
  }
  assert.doesNotMatch(page, /key: "offense"/);
  assert.match(page, /DataTable columns=\{suspensionColumns\}/);
  assert.match(page, /deletedAttendanceCount \+ \(isSuspensionHr \? deletedSuspensions\.length : 0\)/);
  assert.match(page, /if \(deletedAttendanceCount === 0\) return/);
  assert.match(page, /suspensionRestoreImpact\(suspensionRestore\.row\.id\)/);
});

test("legacy employee foregrounds and calendar brand text follow theme tokens", () => {
  const css = read("../src/index.css");
  assert.match(css, /--text-primary: var\(--color-slate-900\)/);
  assert.match(css, /--text-secondary: var\(--color-slate-600\)/);
  assert.match(css, /\.dark \.dark\\:text-slate-100 \{ color: var\(--color-slate-900\)/);
  assert.match(css, /\.dark \.dark\\:text-slate-300 \{ color: var\(--color-slate-700\)/);
  assert.match(css, /\.dark \[class\*="bg-slate-950\/"\]/);
  assert.match(read("../src/components/exemptions/ExemptionPictureGallery.tsx"), /overflow-hidden bg-on-white/);
  assert.match(read("../src/pages/calendar.css"), /color:var\(--color-on-brand\)/);
  const theme = read("../src/context/ThemeContext.tsx");
  assert.match(theme, /root\.classList\.add\("dark"\)/);
  assert.match(theme, /root\.classList\.remove\("dark"\)/);
  assert.match(theme, /useLayoutEffect\(\(\) => \{[\s\S]*?applyThemeClass\(theme\)/);
});
