import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { CalendarDays, ChevronLeft, ChevronRight, CircleX, Clock3, Eye, Pencil, Plus, Search, ShieldCheck, Trash2, UserRoundX, X } from "lucide-react";
import { useEmployees } from "../context/useEmployees";
import { useAuth } from "../context/useAuth";
import { usePreferences } from "../context/usePreferences";
import { EmployeeAvatar } from "../components/employees/EmployeeAvatar";
import { Button } from "../components/ui/Button";
import { ConfirmModal } from "../components/ui/ConfirmModal";
import { toast } from "../components/ui/toastStore";
import { RowActionMenu } from "../components/ui/RowActionMenu";
import { FieldLabel } from "../components/ui/FieldLabel";
import { SearchableCombobox } from "../components/ui/SearchableCombobox";
import { ServiceModal } from "../components/ServiceModal";
import { ServiceAuthorizationCombobox } from "../components/ui/ServiceAuthorizationCombobox";
import { addAuthorizationName, emptyAuthorizationNamePreferences, hideAuthorizationName, readAuthorizationNamePreferences, serviceAuthorizationSuggestions } from "../utils/serviceAuthorizationNames";
import { manilaDate, millisecondsUntilManilaMidnight } from "../utils/newFeatureBadges";
import { operationError } from "../utils/operationFeedback";
import { listLeaveRequests } from "../services/leaveService";
import { offenseLabel, suspensionDates, suspensionStatus } from "../utils/suspensionModel";
import { cancelSuspension, correctSuspensionDates, deleteSuspension, deleteSuspensionWithStoredAppLate, deleteSuspensionWithVerifiedAppLate, listSuspensions, previewStoredAppLate, previewVerifiedAppLate, saveSuspension, suspensionCorrectionImpact, suspensionImpact, type StoredAppLateSource, type SuspensionInput, type SuspensionRecord, type VerifiedAppLateSource } from "../services/suspensionService";

const inputClass = "h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-brand-500 dark:border-border-strong dark:bg-surface";
const emptyForm = (): SuspensionInput => ({ requestId: crypto.randomUUID(), employeeId: "", scheduleMode: "range", dates: [], reason: "", offenseNumber: 1, memoReference: "", authorizedBy: "", approvedBy: "" });
const displayDate = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const normalizedClock = (value: string) => {
  const match = value.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3]);
  if (minute > 59 || second > 59 || hour > (match[4] ? 12 : 23) || (match[4] && hour < 1)) return null;
  if (match[4]) hour = hour % 12 + (match[4].toUpperCase() === "PM" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${match[2]}:${match[3]}`;
};
const displayClock = (value: string) => {
  const normalized = normalizedClock(value);
  if (!normalized) return "Time unavailable";
  const [hours, minutes, seconds] = normalized.split(":");
  const hour = Number(hours);
  return `${hour % 12 || 12}:${minutes}:${seconds} ${hour < 12 ? "AM" : "PM"}`;
};
const statusTone: Record<string, string> = { Upcoming: "bg-brand-700", Active: "bg-danger-600", "In Progress": "bg-warning-500", Completed: "bg-success-600", Cancelled: "bg-slate-400" };
const statusTextTone: Record<string, string> = { Upcoming: "text-brand-700", Active: "text-danger-700", "In Progress": "text-warning-700", Completed: "text-success-700", Cancelled: "text-slate-600" };
const hasConflict = (item: Awaited<ReturnType<typeof suspensionImpact>>[number]) => item.suspension || item.leave || item.service || item.paid_rest || item.exemption || item.manual_absence || item.manual_half_day || item.manual_undertime || item.manual_late;
const hasAttendance = (item: Awaited<ReturnType<typeof suspensionImpact>>[number]) => item.generated_absences + item.generated_lates + item.generated_undertimes + item.generated_half_days + item.source_punches + item.main_punches > 0;
const conflictType = (item: Awaited<ReturnType<typeof suspensionImpact>>[number]) =>
  ([ ["Suspension", item.suspension], ["Leave", item.leave], ["Service", item.service], ["Paid Rest", item.paid_rest], ["Exemption", item.exemption], ["manual Absence", item.manual_absence], ["manual Half-Day", item.manual_half_day], ["manual Undertime", item.manual_undertime], ["manual Late Record", item.manual_late] ] as const).find(([, present]) => present)?.[0] ?? "authorized record";
const deletionReason = (reason: string) => reason.trim() || "No reason provided";
type RecoveryAction = { kind: "cancel" | "correct" | "trash"; record: SuspensionRecord; date?: string; reason: string; impact?: Awaited<ReturnType<typeof suspensionCorrectionImpact>>; summary?: string; storedSource?: StoredAppLateSource; evidenceSource?: VerifiedAppLateSource; sheetName?: string; rowNumber?: string; observedTime?: string; evidenceConfirmed?: boolean };

export default function Suspension() {
  const [searchParams] = useSearchParams();
  const { employees } = useEmployees();
  const { user, workspace } = useAuth();
  const { preferences } = usePreferences();
  const [records, setRecords] = useState<SuspensionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [today, setToday] = useState(() => new Date());
  const [search, setSearch] = useState("");
  const [company, setCompany] = useState("all");
  const [department, setDepartment] = useState("all");
  const [status, setStatus] = useState(() => searchParams.get("status") === "Active" ? "Active" : "all");
  const [month, setMonth] = useState("all");
  const [year, setYear] = useState("all");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<10 | 25 | 50>(preferences.rows);
  const [detail, setDetail] = useState<SuspensionRecord | null>(null);
  const [form, setForm] = useState<SuspensionInput | null>(null);
  const [dateValidationAttempted, setDateValidationAttempted] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [multiple, setMultiple] = useState<string[]>([""]);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [correctionError, setCorrectionError] = useState("");
  const [recoveryAction, setRecoveryAction] = useState<RecoveryAction | null>(null);
  const [pendingSave, setPendingSave] = useState<{ input: SuspensionInput; count: number } | null>(null);
  const namesKey = user && workspace ? `watts-service-authorization-names:${user.id}:${workspace}` : null;
  const [namePreferences, setNamePreferences] = useState(() => namesKey ? readAuthorizationNamePreferences(window.localStorage, namesKey) : emptyAuthorizationNamePreferences());
  useEffect(() => { setNamePreferences(namesKey ? readAuthorizationNamePreferences(window.localStorage, namesKey) : emptyAuthorizationNamePreferences()); }, [namesKey]);
  const suggestions = serviceAuthorizationSuggestions(records.flatMap(record => [record.authorizedBy, record.approvedBy]), namePreferences);
  const saveNamePreferences = (value: typeof namePreferences) => { setNamePreferences(value); if (namesKey) window.localStorage.setItem(namesKey, JSON.stringify(value)); };
  const reload = useCallback(async () => { setLoading(true); try { setRecords(await listSuspensions()); setError(""); } catch (cause) { setError(operationError(cause, "load Suspensions")); } finally { setLoading(false); } }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { const timer = window.setTimeout(() => setToday(new Date()), millisecondsUntilManilaMidnight(today)); return () => window.clearTimeout(timer); }, [today]);
  useEffect(() => { setPage(1); }, [search, company, department, status, month, year, rows]);
  useEffect(() => { if (!form && !detail) return; const close = (event: KeyboardEvent) => { if (event.key === "Escape") { setForm(null); setDetail(null); } }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close); }, [form, detail]);
  const people = useMemo(() => new Map(employees.map(person => [person.id, person])), [employees]);
  const available = employees.filter(person => !person.isDeleted && person.employmentStatus === "active");
  const filtered = useMemo(() => records.filter(record => {
    const person = people.get(record.employeeId); const dates = record.dates.filter(date => date.state === "effective").map(date => date.date);
    return (!search || (person?.fullName ?? "").toLowerCase().includes(search.toLowerCase()))
      && (company === "all" || person?.employer === company)
      && (department === "all" || person?.department === department)
      && (status === "all" || suspensionStatus(dates, !dates.length && !!record.cancelledAt, today) === status)
      && (month === "all" || dates.some(date => Number(date.slice(5, 7)) === Number(month)))
      && (year === "all" || dates.some(date => date.slice(0, 4) === year));
  }).sort((a, b) => { const aDate = a.dates.filter(date => date.state === "effective").map(date => date.date).sort()[0] ?? ""; const bDate = b.dates.filter(date => date.state === "effective").map(date => date.date).sort()[0] ?? ""; return sort === "newest" ? bDate.localeCompare(aDate) : aDate.localeCompare(bDate); }), [records, people, search, company, department, status, month, year, sort, today]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / rows));
  const visible = filtered.slice((page - 1) * rows, page * rows);
  const summary = ["Active", "Upcoming", "In Progress", "Completed"].map(label => ({ label, count: new Set(records.filter(record => suspensionStatus(record.dates.filter(date => date.state === "effective").map(date => date.date), record.dates.every(date => date.state === "cancelled") && !!record.cancelledAt, today) === label).map(record => record.employeeId)).size }));
  const preview = useMemo(() => { if (!form) return { dates: [] as string[], error: "" }; try { return { dates: suspensionDates(form.scheduleMode, start, end, multiple), error: "" }; } catch (cause) { return { dates: [] as string[], error: cause instanceof Error ? cause.message : "Invalid dates" }; } }, [form, start, end, multiple]);
  const openForm = (record?: SuspensionRecord) => { setDetail(null); setForm(record ? { id: record.id, employeeId: record.employeeId, scheduleMode: record.scheduleMode, dates: [], reason: record.reason, offenseNumber: record.offenseNumber, memoReference: record.memoReference, authorizedBy: record.authorizedBy, approvedBy: record.approvedBy } : emptyForm()); const dates = record?.dates.filter(item => item.state === "effective").map(item => item.date).sort() ?? []; setStart(dates[0] ?? ""); setEnd(dates.at(-1) ?? ""); setMultiple(dates.length ? dates : [""]); setFormError(""); setDateValidationAttempted(false); };
  const submit = async () => {
    if (!form) return;
    setDateValidationAttempted(true); setFormError("");
    if (preview.error || !preview.dates.length) { setFormError(preview.error); return; }
    setBusy(true);
    try {
      const input = { ...form, dates: preview.dates };
      const impact = await suspensionImpact(input);
      const conflict = impact.find(hasConflict);
      if (conflict) {
        let kind: string = conflictType(conflict);
        if (conflict.leave && workspace) {
          const leaves = await listLeaveRequests(workspace).catch(() => []);
          const leave = leaves.find(item => item.employeeId === input.employeeId && item.leaveDate === conflict.date && (item.status === "pending" || item.status === "approved"));
          if (leave) kind = `${leave.status} ${leave.leaveType} Leave`;
        }
        setFormError(`${displayDate(conflict.date)} has an existing ${kind}. Review that record before saving the Suspension.`); return;
      }
      const count = impact.filter(hasAttendance).length;
      if (count) { setPendingSave({ input, count }); return; }
      await saveSuspension(input, false); setForm(null); await reload();
    } catch (cause) { setFormError(operationError(cause, "save this Suspension")); }
    finally { setBusy(false); }
  };
  const confirmSave = async () => {
    if (!pendingSave) return;
    setBusy(true);
    try { await saveSuspension(pendingSave.input, true); setPendingSave(null); setForm(null); await reload(); }
    catch (cause) { setPendingSave(null); setFormError(operationError(cause, "save this Suspension")); }
    finally { setBusy(false); }
  };
  const openRecovery = (kind: RecoveryAction["kind"], record: SuspensionRecord, date?: string) => {
    setCorrectionError(""); setRecoveryAction({ kind, record, date, reason: "" });
  };
  const reviewRecovery = async () => {
    if (!recoveryAction || (recoveryAction.kind !== "trash" && !recoveryAction.reason.trim())) return;
    if (recoveryAction.evidenceSource) {
      const { evidenceSource, sheetName, rowNumber, observedTime, evidenceConfirmed, impact } = recoveryAction;
      if (!sheetName?.trim() || !/^[1-9]\d{0,5}$/.test(rowNumber ?? "") || !/^\d{2}:\d{2}:\d{2}$/.test(observedTime ?? "") || !evidenceConfirmed || !impact) {
        setCorrectionError("Open the original Excel file, enter its sheet, row, and exact Time In, then confirm your verification."); return;
      }
      if (observedTime !== normalizedClock(evidenceSource.time_in)) {
        setCorrectionError("The verified Excel Time In does not match the stored Late Record snapshot. Resolve the discrepancy manually."); return;
      }
      setCorrectionError("");
      setRecoveryAction({ ...recoveryAction, summary: `${displayDate(evidenceSource.date)}: restore one Late Record from active upload ${evidenceSource.source_file_name}. Skip ${evidenceSource.deleted_source_count} deleted-source duplicate(s).\nOriginal Excel: ${sheetName.trim()}, row ${rowNumber}, Time In ${observedTime}.\nYou confirm that you checked the original attendance evidence. The Suspension will move to Recycle Bin atomically.` });
      return;
    }
    if (recoveryAction.kind === "cancel") {
      const upcoming = recoveryAction.record.dates.filter(item => item.state === "effective" && item.date > manilaDate());
      setRecoveryAction({ ...recoveryAction, summary: `Cancel ${upcoming.length} upcoming date(s). Served dates remain unchanged.` });
      return;
    }
    setBusy(true);
    try {
      const dates = recoveryAction.kind === "correct" ? [recoveryAction.date!] : recoveryAction.record.dates.filter(item => item.state === "effective").map(item => item.date);
      const impact = dates.length ? await suspensionCorrectionImpact(recoveryAction.record.id, dates) : [];
      if (recoveryAction.kind === "trash" && workspace === "APP" && impact.some(item => item.app_punches === 0 && item.existing_records + item.prevented_records > 0)) {
        if (impact.length !== 1) throw new Error("Historical APP recovery with missing punch rows requires one effective date. Resolve other dates separately with HR.");
        try {
          const storedSource = await previewStoredAppLate(recoveryAction.record.id, impact[0].date);
          setCorrectionError("");
          setRecoveryAction({ ...recoveryAction, impact, storedSource, summary: `${storedSource.employee_name} · ${displayDate(storedSource.date)}\nLate Record · Time In ${storedSource.time_in} · ${Math.floor(storedSource.late_seconds / 60)}m ${storedSource.late_seconds % 60}s late\nRestore one record from active upload ${storedSource.source_file_name}; exclude ${storedSource.deleted_source_count} deleted-upload duplicate(s). The Suspension moves to Recycle Bin in the same transaction.` });
        } catch (storedError) {
          try {
            const evidenceSource = await previewVerifiedAppLate(recoveryAction.record.id, impact[0].date);
            setCorrectionError("");
            setRecoveryAction({ ...recoveryAction, impact, evidenceSource });
          } catch { throw storedError; }
        }
        return;
      }
      const attendanceAffected = impact.some(item => item.existing_records + item.prevented_records + item.app_punches + item.main_punches > 0);
      const summary = attendanceAffected
        ? impact.map(item => `${displayDate(item.date)}: ${item.existing_records} existing generated attendance record(s), ${item.prevented_records} prevented generated record(s), ${item.app_punches + item.main_punches} original source punch(es).`).join("\n")
        : "No attendance records are affected. The Suspension record will move to Recycle Bin.";
      setRecoveryAction({ ...recoveryAction, impact, summary });
    } catch (cause) { setCorrectionError(operationError(cause, "review this Suspension change")); }
    finally { setBusy(false); }
  };
  const confirmRecovery = async () => {
    if (!recoveryAction?.summary || (recoveryAction.kind !== "trash" && !recoveryAction.reason.trim())) return;
    const reason = recoveryAction.kind === "trash" ? deletionReason(recoveryAction.reason) : recoveryAction.reason;
    setBusy(true);
    try {
      if (recoveryAction.kind === "cancel") await cancelSuspension(recoveryAction.record.id, recoveryAction.reason);
      else if (recoveryAction.kind === "correct") await correctSuspensionDates(recoveryAction.record.id, [recoveryAction.date!], recoveryAction.reason, recoveryAction.impact!);
      else if (recoveryAction.storedSource) await deleteSuspensionWithStoredAppLate(recoveryAction.record.id, reason, recoveryAction.impact!, recoveryAction.storedSource);
      else if (recoveryAction.evidenceSource) await deleteSuspensionWithVerifiedAppLate(recoveryAction.record.id, reason, recoveryAction.impact!, {
        date: recoveryAction.evidenceSource.date, source_file_id: recoveryAction.evidenceSource.source_file_id,
        sheet_name: recoveryAction.sheetName!.trim(), row_number: recoveryAction.rowNumber!,
        time_in: recoveryAction.observedTime!, confirmed: true,
      });
      else await deleteSuspension(recoveryAction.record.id, reason, recoveryAction.impact!);
      if (recoveryAction.kind === "trash") toast.success("Suspension deleted", "The record moved to Recycle Bin. Attendance was reconciled for the reviewed dates.");
      setRecoveryAction(null); setDetail(null); await reload();
    } catch (cause) { const message = operationError(cause, recoveryAction.kind === "trash" ? "delete this Suspension" : "complete this Suspension change"); setCorrectionError(message); if (recoveryAction.kind === "trash") toast.error("Suspension not deleted", message); setRecoveryAction(current => current ? { ...current, summary: undefined } : null); }
    finally { setBusy(false); }
  };
  const setName = (key: "authorizedBy" | "approvedBy", value: string) => setForm(current => current ? { ...current, [key]: value } : current);
  const addName = (value: string) => { saveNamePreferences(addAuthorizationName(namePreferences, value)); return value.trim().replace(/\s+/g, " "); };
  const removeName = (value: string) => saveNamePreferences(hideAuthorizationName(namePreferences, value));
  const years = [...new Set(records.flatMap(record => record.dates.map(date => date.date.slice(0, 4))))].sort().reverse();
  const compactDelete = recoveryAction?.kind === "trash" && !recoveryAction.evidenceSource;
  return <div className="mx-auto max-w-7xl space-y-5 ui-fade-in-up">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold text-slate-900">Suspension</h1><p className="text-sm text-slate-500">Manage employee suspension schedules and disciplinary records.</p></div><Button type="button" size="sm" leftIcon={<Plus className="h-3.5 w-3.5"/>} onClick={() => openForm()}>New Suspension</Button></header>
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Suspension summary">{summary.map(({ label, count }, index) => { const Icon = [UserRoundX, CalendarDays, Clock3, ShieldCheck][index]; return <div key={label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm dark:border-border dark:bg-surface"><Icon className="mb-2 h-4 w-4 text-brand-600"/><strong className="block text-xl text-slate-900">{count}</strong><span className="text-xs text-slate-500">{label}</span></div>; })}</section>
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-border dark:bg-surface"><div className="grid gap-2 md:grid-cols-3 xl:grid-cols-6"><label className="relative"><Search aria-hidden="true" className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400"/><input aria-label="Search employee" placeholder="Search employee" value={search} onChange={event => setSearch(event.target.value)} className={`${inputClass} pl-8`}/></label><SearchableCombobox compact label="Company filter" placeholder="All Companies" value={company === "all" ? "All Companies" : company} options={[{ id: "all", label: "All Companies" }, ...[...new Set(available.map(person => person.employer))].map(value => ({ id: value, label: value }))]} onSelect={item => setCompany(item.id)} onClear={() => setCompany("all")}/><SearchableCombobox compact label="Department filter" placeholder="All Departments" value={department === "all" ? "All Departments" : department} options={[{ id: "all", label: "All Departments" }, ...[...new Set(available.map(person => person.department).filter((value): value is string => !!value))].map(value => ({ id: value, label: value }))]} onSelect={item => setDepartment(item.id)} onClear={() => setDepartment("all")}/><SearchableCombobox compact label="Status filter" placeholder="All Status" value={status === "all" ? "All Status" : status} options={["all", "Upcoming", "Active", "In Progress", "Completed", "Cancelled"].map(value => ({ id: value, label: value === "all" ? "All Status" : value }))} onSelect={item => setStatus(item.id)} onClear={() => setStatus("all")}/><SearchableCombobox compact label="Month filter" placeholder="All Months" value={month === "all" ? "All Months" : new Date(2026, Number(month) - 1, 1).toLocaleString("en-PH", { month: "long" })} options={[{ id: "all", label: "All Months" }, ...Array.from({ length: 12 }, (_, index) => ({ id: String(index + 1), label: new Date(2026, index, 1).toLocaleString("en-PH", { month: "long" }) }))]} onSelect={item => setMonth(item.id)} onClear={() => setMonth("all")}/><SearchableCombobox compact label="Year filter" placeholder="All Years" value={year === "all" ? "All Years" : year} options={[{ id: "all", label: "All Years" }, ...years.map(value => ({ id: value, label: value }))]} onSelect={item => setYear(item.id)} onClear={() => setYear("all")}/></div>
      <div className="mt-4 overflow-x-auto"><table className="suspension-registry-table w-full min-w-[920px] table-fixed text-left text-sm"><colgroup><col style={{ width: "28%" }}/><col style={{ width: "30%" }}/><col style={{ width: "13%" }}/><col style={{ width: "9%" }}/><col style={{ width: "13%" }}/><col style={{ width: "7%" }}/></colgroup><thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-border"><tr>{["Employee", "Suspension Schedule", "Offense", "Duration", "Status", "Actions"].map(label => <th key={label} className={`px-3 py-2.5 font-medium ${label === "Actions" ? "text-center" : ""}`}>{label === "Suspension Schedule" ? <button type="button" className="font-medium hover:text-slate-800 dark:hover:text-slate-200" onClick={() => setSort(sort === "newest" ? "oldest" : "newest")}>Suspension Schedule {sort === "newest" ? "↓" : "↑"}</button> : label}</th>)}</tr></thead><tbody>{visible.map(record => { const person = people.get(record.employeeId); const dates = record.dates.filter(item => item.state === "effective").map(item => item.date).sort(); const current = suspensionStatus(dates, !dates.length && !!record.cancelledAt, today); const consecutive = dates.length > 1 && dates.every((date, index) => index === 0 || Date.parse(`${date}T00:00:00Z`) - Date.parse(`${dates[index - 1]}T00:00:00Z`) === 86400000); const displayAsRange = dates.length > 1 && (consecutive || (record.scheduleMode === "range" && record.dates.every(item => item.state === "effective"))); const employeeDetails = [person?.position, person?.employer].filter(Boolean).join(" · "); return <tr key={record.id} className="border-b border-slate-100 transition-colors hover:bg-brand-50/40 last:border-0 dark:border-border dark:hover:bg-surface-muted"><td className="px-3 py-3 align-middle"><div className="flex min-w-0 items-center gap-2.5"><EmployeeAvatar employeeId={record.employeeId} name={person?.fullName ?? "Employee"} size="sm"/><span className="min-w-0"><strong className="block truncate font-medium text-slate-900 dark:text-slate-100">{person?.fullName ?? "Employee"}</strong><small className="block truncate text-xs text-slate-500">{employeeDetails}</small></span></div></td><td className="min-w-0 px-3 py-3 align-middle text-sm text-slate-700 dark:text-slate-300">{!dates.length ? <span className="text-slate-500">Cancelled</span> : <div className="flex min-w-0 flex-wrap gap-1">{(dates.length === 1 ? [displayDate(dates[0])] : displayAsRange ? [`${displayDate(dates[0])} ? ${displayDate(dates.at(-1)!)}`] : dates.map(displayDate)).map((dateLabel, index) => <span key={`${dateLabel}-${index}`} className="inline-flex h-6 items-center whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-medium leading-none text-slate-600 dark:border-border dark:bg-surface-muted dark:text-slate-300">{dateLabel}</span>)}</div>}</td><td className="px-3 py-3 align-middle"><div className="flex items-baseline gap-1.5"><strong className="text-sm font-semibold text-slate-800 dark:text-slate-200">{offenseLabel(record.offenseNumber).split(" ")[0]}</strong><span className="text-xs text-slate-500">Offense</span></div></td><td className="px-3 py-3 align-middle font-medium tabular-nums text-slate-700 dark:text-slate-300">{dates.length} {dates.length === 1 ? "day" : "days"}</td><td className="px-3 py-3 align-middle"><span className={`inline-flex items-center gap-2 text-xs font-medium ${statusTextTone[current]}`}><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${statusTone[current]}`}/>{current}</span></td><td className="px-3 py-3 align-middle text-center"><div className="flex justify-center"><RowActionMenu
          label={"Actions for " + (person?.fullName ?? "employee")}
          items={[
            { label: "View Details", icon: <Eye className="h-4 w-4"/>, onSelect: () => setDetail(record) },
            { label: "Edit Suspension", icon: <Pencil className="h-4 w-4"/>, onSelect: () => openForm(record) },
            { label: "Cancel Suspension", icon: <CircleX className="h-4 w-4"/>, destructive: true, disabled: busy || !record.dates.some(item => item.state === "effective" && item.date > manilaDate()), onSelect: () => openRecovery("cancel", record) },
            { label: "Delete Suspension", icon: <Trash2 className="h-4 w-4"/>, destructive: true, disabled: busy, onSelect: () => openRecovery("trash", record) },
          ]}
        /></div></td></tr>; })}</tbody></table>{loading && <p className="py-8 text-center text-sm text-slate-500">Loading suspensions…</p>}{!loading && !visible.length && <p className="py-8 text-center text-sm text-slate-500">No suspensions match these filters.</p>}{error && <p role="alert" className="py-3 text-sm text-danger-600">{error.includes("does not exist") ? "Suspension is unavailable until migration 080 is reviewed and applied." : error}</p>}</div>
      <footer className="mt-3 flex items-center justify-between text-xs text-slate-500"><div>Showing {filtered.length ? (page - 1) * rows + 1 : 0}–{Math.min(page * rows, filtered.length)} of {filtered.length} <label className="ml-3">Rows <select value={rows} onChange={event => setRows(Number(event.target.value) as 10 | 25 | 50)} className="ml-1 rounded border border-slate-200 bg-white p-1 dark:border-border dark:bg-surface">{[10, 25, 50].map(value => <option key={value}>{value}</option>)}</select></label></div><div className="flex items-center gap-2"><button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-full border border-slate-200 p-1 disabled:opacity-40"><ChevronLeft className="h-4 w-4"/></button><span>{page} / {pageCount}</span><button aria-label="Next page" disabled={page >= pageCount} onClick={() => setPage(page + 1)} className="rounded-full border border-slate-200 p-1 disabled:opacity-40"><ChevronRight className="h-4 w-4"/></button></div></footer>
    </section>
    {detail && <div role="presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={event => { if (event.target === event.currentTarget) setDetail(null); }}><section role="dialog" aria-modal="true" aria-label="Suspension details" className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-border dark:bg-surface"><header className="mb-4 flex justify-between"><h2 className="text-lg font-semibold text-slate-900">Suspension Details</h2><button aria-label="Close details" onClick={() => setDetail(null)}><X className="h-4 w-4"/></button></header><div className="mb-4 flex items-center gap-3"><EmployeeAvatar employeeId={detail.employeeId} name={people.get(detail.employeeId)?.fullName ?? "Employee"}/><div><strong className="block text-slate-900">{people.get(detail.employeeId)?.fullName}</strong><span className="text-xs text-slate-500">{people.get(detail.employeeId)?.employer} · {people.get(detail.employeeId)?.department} · {people.get(detail.employeeId)?.position}</span></div></div><dl className="grid grid-cols-2 gap-3 text-sm">{[["Status", detail.status], ["Offense", offenseLabel(detail.offenseNumber)], ["Duration", `${detail.dates.filter(date => date.state === "effective").length} ${detail.dates.filter(date => date.state === "effective").length === 1 ? "day" : "days"}`], ["Authorized By", detail.authorizedBy], ["Approved By", detail.approvedBy], ...(detail.memoReference ? [["Memo Reference No.", detail.memoReference]] : []), ["Reason", detail.reason]].map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="text-slate-900">{value}</dd></div>)}</dl><h3 className="mt-4 text-sm font-semibold">Schedule</h3><ul className="mt-2 space-y-1 text-sm">{detail.dates.sort((a,b) => a.date.localeCompare(b.date)).map(date => <li key={date.date} className="flex justify-between rounded bg-slate-50 px-2 py-1 dark:bg-surface-muted"><span>{displayDate(date.date)}</span><span>{date.state === "cancelled" ? "Cancelled" : date.date === manilaDate() ? "Today" : date.date < manilaDate() ? "Passed" : "Upcoming"}{date.reviewRequired ? " · Punch review" : ""}</span></li>)}</ul>{correctionError && <p role="alert" className="mt-2 text-xs text-danger-600">{correctionError}</p>}<div className="mt-5 flex justify-end gap-2"><button onClick={() => openForm(detail)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">Edit</button></div></section></div>}
    {form && <ServiceModal compact title={form.id ? "Edit Suspension" : "New Suspension"} onClose={() => setForm(null)}>
      <div className="space-y-4">
        <SearchableCombobox label="Employee" required placeholder="Search employee" value={available.find(person => person.id === form.employeeId)?.fullName ?? ""} options={available.map(person => ({ id: person.id, label: person.fullName, secondary: person.position ?? "", avatar: <EmployeeAvatar employeeId={person.id} name={person.fullName} size="sm"/> }))} onSelect={item => setForm({ ...form, employeeId: item.id })} onClear={() => setForm({ ...form, employeeId: "" })}/>
        <div>
          <FieldLabel required className="mb-1.5">Suspension Schedule</FieldLabel>
          <div className="mb-2 inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-border">{(["range", "multiple"] as const).map(mode => <button key={mode} type="button" onClick={() => { setDateValidationAttempted(true); setForm({ ...form, scheduleMode: mode }); }} className={`rounded-md px-3 py-1.5 text-xs ${form.scheduleMode === mode ? "bg-brand-600 text-on-brand" : "text-slate-500 dark:text-slate-400"}`}>{mode === "range" ? "Date Range" : "Multiple Dates"}</button>)}</div>
          {form.scheduleMode === "range" ? <div className="grid gap-3 sm:grid-cols-2"><div><FieldLabel required htmlFor="suspension-start" className="mb-1">Suspension Start</FieldLabel><input id="suspension-start" type="date" required value={start} onChange={event => { setStart(event.target.value); setDateValidationAttempted(true); }} className={`${inputClass} dark:[color-scheme:dark]`}/></div><div><FieldLabel required htmlFor="suspension-end" className="mb-1">Suspension End</FieldLabel><input id="suspension-end" type="date" required value={end} onChange={event => { setEnd(event.target.value); setDateValidationAttempted(true); }} className={`${inputClass} dark:[color-scheme:dark]`}/></div></div> : <div className="space-y-2">{multiple.map((value, index) => <div key={index} className="flex gap-2"><input aria-label={`Suspension date ${index + 1}`} type="date" required value={value} onChange={event => { setMultiple(multiple.map((item, position) => position === index ? event.target.value : item)); setDateValidationAttempted(true); }} className={`${inputClass} dark:[color-scheme:dark]`}/>{multiple.length > 1 && <button aria-label={`Remove date ${index + 1}`} type="button" onClick={() => setMultiple(multiple.filter((_, position) => position !== index))} className="rounded border border-slate-200 px-2 dark:border-border"><X className="h-4 w-4"/></button>}</div>)}<button type="button" onClick={() => { setMultiple([...multiple, ""]); setDateValidationAttempted(true); }} className="text-xs font-medium text-brand-700">+ Add Suspension Date</button></div>}
          {preview.dates.length > 0 && <p className="mt-2 text-xs text-slate-600 ">{preview.dates.length} scheduled {preview.dates.length === 1 ? "day" : "days"}: {preview.dates.map(displayDate).join(", ")}</p>}
          {dateValidationAttempted && preview.error && <p role="alert" className="mt-2 text-xs text-danger-600">{preview.error}</p>}
        </div>
        <div><FieldLabel htmlFor="suspension-reason" required className="mb-1">Reason for Suspension</FieldLabel><textarea id="suspension-reason" required rows={3} value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} className={`${inputClass} h-auto py-2`}/></div>
        <div><FieldLabel htmlFor="suspension-offense" required className="mb-1">Offense</FieldLabel><select id="suspension-offense" required value={form.offenseNumber} onChange={event => setForm({ ...form, offenseNumber: Number(event.target.value) })} className={`${inputClass} dark:[color-scheme:dark]`}>{Array.from({ length: 20 }, (_, index) => <option key={index + 1} value={index + 1}>{offenseLabel(index + 1)}</option>)}</select></div>
        <div><FieldLabel htmlFor="suspension-memo" className="mb-1">Memo Reference No.</FieldLabel><input id="suspension-memo" value={form.memoReference} onChange={event => setForm({ ...form, memoReference: event.target.value })} className={inputClass}/></div>
        <div className="grid gap-3 sm:grid-cols-2"><ServiceAuthorizationCombobox label="Authorized By" required value={form.authorizedBy} options={suggestions} onChange={value => setName("authorizedBy", value)} onCreate={value => setName("authorizedBy", addName(value))} onRemove={removeName}/><ServiceAuthorizationCombobox label="Approved By" required value={form.approvedBy} options={suggestions} onChange={value => setName("approvedBy", value)} onCreate={value => setName("approvedBy", addName(value))} onRemove={removeName}/></div>
        {formError && <p role="alert" className="text-xs text-danger-600">{formError}</p>}
        <footer className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-border"><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button disabled={busy || !form.employeeId || !form.reason.trim() || !form.authorizedBy.trim() || !form.approvedBy.trim()} onClick={() => void submit()}>{busy ? "Saving…" : "Save Suspension"}</Button></footer>
      </div>
    </ServiceModal>}
    <ConfirmModal open={!!pendingSave} title="Review attendance impact" tone="warning"
      description={`${pendingSave?.count ?? 0} Suspension date(s) affect uploaded attendance or generated records. Confirm source-backed reconciliation before saving.`}
      confirmLabel="Confirm and Save" loading={busy} onConfirm={() => void confirmSave()} onCancel={() => setPendingSave(null)}/>
    {recoveryAction && !recoveryAction.summary && <ServiceModal compact narrow={compactDelete} compactContent={compactDelete} title={recoveryAction.kind === "cancel" ? "Cancel Upcoming Suspension Dates" : recoveryAction.kind === "correct" ? "Correct Suspension Date" : "Delete Suspension"} onClose={() => !busy && setRecoveryAction(null)}>
      <div className={compactDelete ? "space-y-3" : "space-y-4"}>
        <p className="text-sm text-slate-600 dark:text-slate-300">{compactDelete ? "Enter a reason for deleting this suspension." : recoveryAction.kind === "cancel" ? "Only upcoming dates will be cancelled. Served dates remain unchanged." : "Review the attendance impact before confirming this change."}</p>
        <div><FieldLabel htmlFor="suspension-action-reason" required={recoveryAction.kind !== "trash"} className="mb-1">{recoveryAction.kind === "trash" ? "Deletion Reason (Optional)" : "Reason"}</FieldLabel><textarea id="suspension-action-reason" rows={compactDelete ? 2 : 3} value={recoveryAction.reason} onChange={event => setRecoveryAction({ ...recoveryAction, reason: event.target.value })} className={`${inputClass} h-auto py-2 ${compactDelete ? "resize-none" : ""}`}/>{recoveryAction.kind === "trash" && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">If blank, “No reason provided” is recorded in the audit history.</p>}</div>
        {recoveryAction.evidenceSource && <section className="space-y-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-border">
          <div><strong className="text-slate-900 dark:text-slate-100">Verify original APP attendance</strong><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">The active upload has a prevented Late Record, but no retained original punch row. Open the original Excel file before continuing.</p></div>
          <p className="text-xs text-slate-700 dark:text-slate-200">{displayDate(recoveryAction.evidenceSource.date)} · {recoveryAction.evidenceSource.source_file_name} · Stored Time In {recoveryAction.evidenceSource.time_in} · {recoveryAction.evidenceSource.deleted_source_count} deleted-source duplicate(s) will not be restored.</p>
          <div className="grid gap-2 sm:grid-cols-3"><div><FieldLabel htmlFor="verified-app-sheet" required className="mb-1">Excel Sheet</FieldLabel><input id="verified-app-sheet" value={recoveryAction.sheetName ?? ""} onChange={event => setRecoveryAction({ ...recoveryAction, sheetName: event.target.value })} className={inputClass}/></div><div><FieldLabel htmlFor="verified-app-row" required className="mb-1">Row Number</FieldLabel><input id="verified-app-row" inputMode="numeric" value={recoveryAction.rowNumber ?? ""} onChange={event => setRecoveryAction({ ...recoveryAction, rowNumber: event.target.value })} className={inputClass}/></div><div><FieldLabel htmlFor="verified-app-time" required className="mb-1">Excel Time In</FieldLabel><input id="verified-app-time" type="time" step="1" value={recoveryAction.observedTime ?? ""} onChange={event => setRecoveryAction({ ...recoveryAction, observedTime: event.target.value })} className={`${inputClass} dark:[color-scheme:dark]`}/></div></div>
          <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200"><input type="checkbox" checked={!!recoveryAction.evidenceConfirmed} onChange={event => setRecoveryAction({ ...recoveryAction, evidenceConfirmed: event.target.checked })}/><span>I verified this employee, date and Time In against the original Excel attendance sheet.</span></label>
        </section>}
        {correctionError && <p role="alert" className="text-sm text-danger-600">{correctionError}</p>}
        <footer className={`flex justify-end gap-2 border-t border-slate-200 dark:border-border ${compactDelete ? "pt-3" : "pt-4"}`}><Button size={compactDelete ? "sm" : "md"} variant="secondary" disabled={busy} onClick={() => setRecoveryAction(null)}>Cancel</Button><Button size={compactDelete ? "sm" : "md"} disabled={busy || (recoveryAction.kind !== "trash" && !recoveryAction.reason.trim())} onClick={() => void reviewRecovery()}>{busy ? "Reviewing…" : recoveryAction.evidenceSource ? "Confirm Excel Evidence" : "Review Impact"}</Button></footer>
      </div>
    </ServiceModal>}
    <ConfirmModal open={!!recoveryAction?.summary} title={recoveryAction?.kind === "trash" ? "Confirm Suspension Deletion" : "Confirm Suspension Change"} tone="danger"
      wide={!!recoveryAction?.storedSource}
      description={recoveryAction?.storedSource ? undefined : <span className="whitespace-pre-line">{recoveryAction?.summary}</span>}
      content={recoveryAction?.storedSource && <div className="space-y-4 text-slate-800 dark:text-slate-100">
        <dl className="space-y-2.5">
          {([
            ["Employee", recoveryAction.storedSource.employee_name],
            ["HR Office", recoveryAction.record.hrScope === "ITC" ? "ITC Plant" : "Main Office"],
            ["Attendance Date", displayDate(recoveryAction.storedSource.date)],
            ["Record Type", recoveryAction.storedSource.record_type],
            ["Time In", displayClock(recoveryAction.storedSource.time_in)],
            ["Late Duration", `${Math.floor(recoveryAction.storedSource.late_seconds / 60)}m ${recoveryAction.storedSource.late_seconds % 60}s`],
          ] as const).map(([label, value]) => <div key={label} className="grid grid-cols-[110px_minmax(0,1fr)] items-start gap-3"><dt className="text-xs font-medium text-slate-500 dark:text-slate-300">{label}</dt><dd className="min-w-0 text-sm font-medium leading-5">{value}</dd></div>)}
        </dl>
        <div className="border-t border-slate-200 pt-3 dark:border-border"><span className="block text-xs font-medium text-slate-500 dark:text-slate-300">Source File</span><p className="mt-1 break-words text-sm">{recoveryAction.storedSource.source_file_name}</p></div>
        <p className="rounded-lg bg-slate-50 p-3 text-sm leading-5 text-slate-700 dark:bg-surface-muted dark:text-slate-200">One valid attendance record will be restored. {recoveryAction.storedSource.deleted_source_count} deleted-upload {recoveryAction.storedSource.deleted_source_count === 1 ? "duplicate will" : "duplicates will"} be excluded. The Suspension will move to Recycle Bin.</p>
      </div>}
      confirmLabel={recoveryAction?.kind === "cancel" ? "Cancel Upcoming Dates" : recoveryAction?.kind === "correct" ? "Confirm Correction" : recoveryAction?.storedSource ? "Restore & Delete" : "Move to Recycle Bin"}
      loading={busy} onConfirm={() => void confirmRecovery()} onCancel={() => setRecoveryAction(null)}/>
  </div>;
}
