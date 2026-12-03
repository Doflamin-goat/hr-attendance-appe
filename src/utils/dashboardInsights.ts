import { addDays, birthdayDay, monday } from "./calendarModel.ts";
import type { MainDailyAttendance } from "./mainAttendance.ts";
import type { LateRecord, UploadedAttendanceFile } from "../context/AttendanceContext.tsx";
import type { Employee } from "../services/employeeService.ts";

export function formatDashboardDate(value: string) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = match ? `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}` : value;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : new Date(NaN);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso
    ? date.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    : "Date unavailable";
}

export function workforceSeries(records: MainDailyAttendance[], today: string) {
  const [year, month] = today.split("-").map(Number);
  return Array.from({ length: 12 }, (_, index) => {
    const start = new Date(Date.UTC(year, month - 12 + index, 1));
    const key = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`;
    const ids = new Set(records.filter((record) => record.workDate.startsWith(key) && record.employeeId && (record.status === "complete" || record.status === "missing_checkout")).map((record) => record.employeeId));
    return { month: key, label: start.toLocaleDateString("en-PH", { month: "short", timeZone: "UTC" }), count: ids.size || null };
  });
}

function validAttendanceMonth(value: string) {
  const displayDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const date = displayDate
    ? `${displayDate[3]}-${displayDate[1].padStart(2, "0")}-${displayDate[2].padStart(2, "0")}` : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date.slice(0, 7) : null;
}

export function employeePunctualityCoverage(files: UploadedAttendanceFile[], employees: Employee[]) {
  const ids = new Set(employees.filter((person) => person.workspace === "APP" && person.hrScope === "ITC").map((person) => person.id));
  const months = new Set<string>();
  for (const file of files) for (const record of [...file.lateRecords, ...file.generatedUndertimes]) {
    if (!record.employeeId || !ids.has(record.employeeId)) continue;
    const month = validAttendanceMonth(record.date);
    if (month) months.add(month);
  }
  return months;
}

export function employeePunctualitySeries(records: LateRecord[], employees: Employee[], today: string, coveredMonths: ReadonlySet<string> = new Set()) {
  const [year, month] = today.split("-").map(Number);
  const scoped = employees.filter((employee) => employee.workspace === "APP" && employee.hrScope === "ITC");
  const ids = new Set(scoped.map((employee) => employee.id));
  const names = new Map<string, Set<string>>();
  for (const employee of scoped) for (const name of [employee.fullName, employee.attendanceName]) {
    const key = name?.trim().replace(/\s+/g, " ").toLowerCase();
    if (key) names.set(key, (names.get(key) ?? new Set<string>()).add(employee.id));
  }
  const byMonth = new Map<string, Set<string>>();
  for (const record of records) {
    if (record.isDeleted || (record.workspace && record.workspace !== "APP") ||
      Math.max(record.totalSecondsLate || 0, (record.minutesLate || 0) * 60 + (record.secondsLate || 0)) <= 0) continue;
    const monthKey = validAttendanceMonth(record.workDate ?? record.date);
    if (!monthKey) continue;
    const key = record.name.trim().replace(/\s+/g, " ").toLowerCase();
    const matches = names.get(key);
    const employeeId = record.employeeId && ids.has(record.employeeId) ? record.employeeId
      : !record.employeeId && matches?.size === 1 ? [...matches][0] : null;
    if (!employeeId) continue;
    byMonth.set(monthKey, (byMonth.get(monthKey) ?? new Set<string>()).add(employeeId));
  }
  return Array.from({ length: 3 }, (_, index) => {
    const start = new Date(Date.UTC(year, month - 4 + index, 1));
    const key = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`;
    const count = byMonth.get(key)?.size;
    return { month: key, label: start.toLocaleDateString("en-PH", { month: "short", timeZone: "UTC" }), count: count ?? (coveredMonths.has(key) ? 0 : null) };
  });
}

export function employeePunctualityChange(series: ReturnType<typeof employeePunctualitySeries>) {
  const first = series[0]?.count;
  const latest = series[series.length - 1]?.count;
  return first && latest !== null && latest !== undefined ? Math.round(((latest - first) / first) * 100) : null;
}

export function workingWeek(today: string) {
  const start = monday(today);
  return Array.from({ length: 6 }, (_, index) => addDays(start, index));
}

export function upcomingBirthday(birthDate: string, today: string) {
  const year = Number(today.slice(0, 4));
  const thisYear = birthdayDay(birthDate, year);
  const date = thisYear >= today ? thisYear : birthdayDay(birthDate, year + 1);
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  return days <= 30 ? { date, days } : null;
}
