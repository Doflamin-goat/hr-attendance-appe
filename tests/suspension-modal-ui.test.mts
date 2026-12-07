import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Suspension actions and dialog use the shared Exemptions UI components", () => {
  const page = read("../src/pages/Suspension.tsx");
  const exemptions = read("../src/pages/Exemptions.tsx");
  assert.ok(exemptions.includes('<Button size="sm" leftIcon={<Plus className="h-3.5 w-3.5" />}'));
  assert.ok(page.includes('<Button type="button" size="sm" leftIcon={<Plus className="h-3.5 w-3.5"/>}'));
  assert.ok(page.includes(">New Suspension</Button>"));
  assert.match(page, /form && <ServiceModal compact title=\{form\.id \? "Edit Suspension" : "New Suspension"\}/);
  assert.ok(page.includes('<Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button>'));
  assert.match(page, /<Button disabled=\{busy \|\| !form\.employeeId/);
  assert.match(page, /border-t border-slate-200 pt-4 dark:border-border/);
});

test("Suspension form controls use readable dark styling and defer date errors until interaction", () => {
  const page = read("../src/pages/Suspension.tsx");
  const combobox = read("../src/components/ui/SearchableCombobox.tsx");
  const authorization = read("../src/components/ui/ServiceAuthorizationCombobox.tsx");
  assert.match(page, /dark:\[color-scheme:dark\]/);
  assert.match(page, /dateValidationAttempted && preview\.error/);
  assert.match(page, /setDateValidationAttempted\(false\)/);
  assert.match(page, /setDateValidationAttempted\(true\)/);
  for (const control of [combobox, authorization]) {
    assert.match(control, /text-slate-800/);
    assert.match(control, /dark:bg-surface/);
    assert.doesNotMatch(control, /dark:text-slate-100/);
  }
});

test("shared modal backdrop and Calendar primary controls follow the shared standard", () => {
  const modal = read("../src/components/ServiceModal.tsx");
  const calendar = read("../src/pages/Calendar.tsx");
  const calendarCss = read("../src/pages/calendar.css");
  assert.match(modal, /bg-black\/50[^`]*backdrop-blur-sm/);
  assert.match(modal, /dark:bg-surface/);
  assert.ok(calendar.includes('<Button size="sm" leftIcon={<Plus className="h-3.5 w-3.5"/>}'));
  assert.ok(calendar.includes(">New Event</Button>"));
  assert.ok(calendar.includes('<Button type="submit" size="sm" className="cal-standard-primary"'));
  assert.match(calendarCss, /\.cal-overlay\{[^}]*background:rgba\(0,0,0,\.5\);backdrop-filter:blur\(4px\);animation:ui-overlay-in 160ms ease-out both/);
});

test("Employees and Suspension share the anchored portal action menu", () => {
  const page = read("../src/pages/Suspension.tsx");
  const employees = read("../src/pages/EmployeesPage.tsx");
  const menu = read("../src/components/ui/RowActionMenu.tsx");
  assert.match(page, /<RowActionMenu/);
  assert.match(employees, /<RowActionMenu/);
  assert.match(page, /Eye className/);
  assert.match(page, /Pencil className/);
  assert.match(page, /CircleX className/);
  assert.match(page, /destructive: true/);
  assert.match(menu, /createPortal\([\s\S]*?document\.body\)/);
  assert.match(menu, /w-48[^"]*rounded-xl[^"]*shadow-xl/);
  assert.match(menu, /window\.innerHeight - rect\.bottom/);
  assert.match(menu, /window\.addEventListener\("scroll", placeMenu, true\)/);
  assert.match(menu, /window\.addEventListener\("keydown", handleEscape\)/);
  assert.match(menu, /event\.key !== "Escape"/);
  assert.match(menu, /role="menuitem"/);
  assert.match(menu, /ArrowDown/);
  assert.match(menu, /dark:bg-surface/);
});

test("Suspension deletion stays in the HR impact-preview and soft-restore flow", () => {
  const page = read("../src/pages/Suspension.tsx");
  const service = read("../src/services/suspensionService.ts");
  const recycleBin = read("../src/pages/RecycleBin.tsx");
  assert.match(page, /label: "Delete Suspension"[\s\S]*?onSelect: \(\) => openRecovery\("trash", record\)/);
  assert.match(page, /recoveryAction\.record\.dates\.filter\(item => item\.state === "effective"\)/);
  assert.match(page, /suspensionCorrectionImpact\(recoveryAction\.record\.id, dates\)/);
  assert.match(page, /const reason = recoveryAction\.kind === "trash" \? deletionReason\(recoveryAction\.reason\) : recoveryAction\.reason/);
  assert.match(page, /deleteSuspension\(recoveryAction\.record\.id, reason, recoveryAction\.impact!\)/);
  assert.match(page, /Deletion Reason/);
  assert.match(service, /rpc\("delete_suspension", \{[\s\S]*?p_confirm_impact: true, p_expected_impact: impact/);
  assert.match(recycleBin, /restoreSuspension\(suspensionRestore\.row\.id, suspensionRestore\.reason, suspensionRestore\.impact\)/);
});

test("stored attendance deletion confirmation uses an aligned, theme-aware summary", () => {
  const page = read("../src/pages/Suspension.tsx");
  const modal = read("../src/components/ui/ConfirmModal.tsx");
  assert.match(page, /wide=\{!!recoveryAction\?\.storedSource\}/);
  assert.match(modal, /wide \? "max-w-\[480px\]" : "max-w-md"/);
  assert.match(modal, /content && <div[^>]*>\{content\}<\/div>/);
  assert.match(page, /\["Employee", recoveryAction\.storedSource\.employee_name\]/);
  assert.match(page, /\["HR Office", recoveryAction\.record\.hrScope/);
  for (const label of ["Attendance Date", "Record Type", "Time In", "Late Duration", "Source File"])
    assert.ok(page.includes(label), `${label} appears in the confirmation`);
  assert.match(page, /grid-cols-\[110px_minmax\(0,1fr\)\]/);
  assert.match(page, /displayClock\(recoveryAction\.storedSource\.time_in\)/);
  assert.match(page, /hour % 12 \|\| 12/);
  assert.match(page, /One valid attendance record will be restored/);
  assert.match(page, /deleted-upload.*duplicates will.*Recycle Bin/);
  assert.match(page, /recoveryAction\?\.storedSource \? "Restore & Delete"/);
  assert.match(modal, /dark:bg-surface-muted/);
  assert.match(page, /dark:text-slate-100/);
});

test("initial Delete Suspension dialog is compact without changing the recovery confirmation", () => {
  const page = read("../src/pages/Suspension.tsx");
  const modal = read("../src/components/ServiceModal.tsx");
  assert.match(page, /const compactDelete = recoveryAction\?\.kind === "trash" && !recoveryAction\.evidenceSource/);
  assert.match(page, /<ServiceModal compact narrow=\{compactDelete\} compactContent=\{compactDelete\}/);
  assert.match(modal, /narrow \? "sm:max-w-\[400px\]"/);
  assert.match(page, /Enter a reason for deleting this suspension\./);
  assert.match(page, /rows=\{compactDelete \? 2 : 3\}/);
  assert.match(page, /compactDelete \? "resize-none" : ""/);
  assert.match(page, /size=\{compactDelete \? "sm" : "md"\}/);
  assert.match(page, /wide=\{!!recoveryAction\?\.storedSource\}/);
  assert.match(page, /recoveryAction\?\.storedSource \? "Restore & Delete"/);
});

test("deletion reason is optional while cancellation and correction remain reason-gated", () => {
  const page = read("../src/pages/Suspension.tsx");
  assert.match(page, /deletionReason = \(reason: string\) => reason\.trim\(\) \|\| "No reason provided"/);
  assert.match(page, /required=\{recoveryAction\.kind !== "trash"\}/);
  assert.match(page, /Deletion Reason \(Optional\)/);
  assert.match(page, /If blank, “No reason provided” is recorded in the audit history/);
  assert.match(page, /disabled=\{busy \|\| \(recoveryAction\.kind !== "trash" && !recoveryAction\.reason\.trim\(\)\)\}/);
  assert.match(page, /const reason = recoveryAction\.kind === "trash" \? deletionReason\(recoveryAction\.reason\) : recoveryAction\.reason/);
  assert.match(page, /deleteSuspensionWithStoredAppLate\(recoveryAction\.record\.id, reason,/);
  assert.match(page, /deleteSuspensionWithVerifiedAppLate\(recoveryAction\.record\.id, reason,/);
  assert.match(page, /deleteSuspension\(recoveryAction\.record\.id, reason,/);
  assert.match(page, /recoveryAction\.kind !== "trash" && !recoveryAction\.reason\.trim\(\)/);
});

test("Suspension Details keeps information and Edit while actions stay in the menu", () => {
  const page = read("../src/pages/Suspension.tsx");
  const details = page.match(/\{detail && <div[\s\S]*?\{form && <ServiceModal/)?.[0] ?? "";
  assert.match(details, /Suspension Details/);
  assert.match(details, /aria-label="Close details"/);
  assert.match(details, /onClick=\{\(\) => openForm\(detail\)\}[\s\S]*?>Edit<\/button>/);
  assert.match(details, /length === 1 \? "day" : "days"/);
  assert.doesNotMatch(details, /Cancel upcoming|Move to Recycle Bin|correctServedDate/);
  assert.match(page, /label: "Cancel Suspension"/);
  assert.match(page, /label: "Delete Suspension"/);
});

test("Suspension registry groups employee details and uses compact schedule and status styling", () => {
  const page = read("../src/pages/Suspension.tsx");
  assert.match(page, /\["Employee", "Suspension Schedule", "Offense", "Duration", "Status", "Actions"\]/);
  assert.doesNotMatch(page, /\["Employee", "Company", "Suspension Schedule"/);
  assert.match(page, /person\?\.position, person\?\.employer/);
  assert.match(page, /dates\.map\(displayDate\)/);
  assert.match(page, /inline-flex h-6 items-center whitespace-nowrap rounded-md border/);
  assert.match(page, /displayAsRange/);
  assert.match(page, /label="Month filter"[\s\S]*label="Year filter"/);
  assert.match(page, /label === "Actions" \? "text-center"/);
  assert.match(page, /align-middle text-center"><div className="flex justify-center"><RowActionMenu/);
  assert.match(page, /statusTextTone\[current\]/);
  assert.match(page, /\{offenseLabel\(record\.offenseNumber\)\.split\(" "\)\[0\]\}/);
  assert.match(page, /dark:border-border dark:hover:bg-surface-muted/);
});
