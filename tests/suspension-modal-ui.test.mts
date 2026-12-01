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
