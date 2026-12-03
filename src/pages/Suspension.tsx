import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { CalendarDays, ChevronLeft, ChevronRight, CircleX, Clock3, Eye, Pencil, Plus, Search, ShieldCheck, UserRoundX, X } from "lucide-react";
import { useEmployees } from "../context/EmployeesContext";
import { useAuth } from "../context/AuthContext";
import { usePreferences } from "../context/PreferencesContext";
import { EmployeeAvatar } from "../components/employees/EmployeeAvatar";
import { Button } from "../components/ui/Button";
import { RowActionMenu } from "../components/ui/RowActionMenu";
import { FieldLabel } from "../components/ui/FieldLabel";
import { SearchableCombobox } from "../components/ui/SearchableCombobox";
import { ServiceModal } from "../components/ServiceModal";
import { ServiceAuthorizationCombobox } from "../components/ui/ServiceAuthorizationCombobox";
import { addAuthorizationName, emptyAuthorizationNamePreferences, hideAuthorizationName, readAuthorizationNamePreferences, serviceAuthorizationSuggestions } from "../utils/serviceAuthorizationNames";
import { manilaDate, millisecondsUntilManilaMidnight } from "../utils/newFeatureBadges";
import { offenseLabel, suspensionDates, suspensionStatus } from "../utils/suspensionModel";
import { cancelSuspension, correctSuspensionDates, deleteSuspension, listSuspensions, saveSuspension, suspensionCorrectionImpact, suspensionImpact, type SuspensionInput, type SuspensionRecord } from "../services/suspensionService";

const inputClass = "h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-brand-500 dark:border-border-strong dark:bg-surface";
const emptyForm = (): SuspensionInput => ({ requestId: crypto.randomUUID(), employeeId: "", scheduleMode: "range", dates: [], reason: "", offenseNumber: 1, memoReference: "", authorizedBy: "", approvedBy: "" });
const displayDate = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const statusTone: Record<string, string> = { Upcoming: "bg-brand-700", Active: "bg-danger-600", "In Progress": "bg-warning-500", Completed: "bg-success-600", Cancelled: "bg-slate-400" };
const statusTextTone: Record<string, string> = { Upcoming: "text-brand-700 dark:text-brand-300", Active: "text-danger-700 dark:text-danger-300", "In Progress": "text-warning-700 dark:text-warning-300", Completed: "text-success-700 dark:text-success-300", Cancelled: "text-slate-600 dark:text-slate-300" };
const hasConflict = (item: Awaited<ReturnType<typeof suspensionImpact>>[number]) => item.suspension || item.leave || item.service || item.paid_rest || item.exemption || item.manual_absence || item.manual_half_day || item.manual_undertime || item.manual_late;
const hasAttendance = (item: Awaited<ReturnType<typeof suspensionImpact>>[number]) => item.generated_absences + item.generated_lates + item.generated_undertimes + item.generated_half_days + item.source_punches + item.main_punches > 0;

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
  const namesKey = user && workspace ? `watts-service-authorization-names:${user.id}:${workspace}` : null;
  const [namePreferences, setNamePreferences] = useState(() => namesKey ? readAuthorizationNamePreferences(window.localStorage, namesKey) : emptyAuthorizationNamePreferences());
  useEffect(() => { setNamePreferences(namesKey ? readAuthorizationNamePreferences(window.localStorage, namesKey) : emptyAuthorizationNamePreferences()); }, [namesKey]);
  const suggestions = serviceAuthorizationSuggestions(records.flatMap(record => [record.authorizedBy, record.approvedBy]), namePreferences);
  const saveNamePreferences = (value: typeof namePreferences) => { setNamePreferences(value); if (namesKey) window.localStorage.setItem(namesKey, JSON.stringify(value)); };
  const reload = useCallback(async () => { setLoading(true); try { setRecords(await listSuspensions()); setError(""); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load Suspensions"); } finally { setLoading(false); } }, []);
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
  const submit = async () => { if (!form) return; setDateValidationAttempted(true); setFormError(""); if (preview.error || !preview.dates.length) { setFormError(preview.error); return; } setBusy(true); try { const input = { ...form, dates: preview.dates }; const impact = await suspensionImpact(input); const conflict = impact.find(hasConflict); if (conflict) { setFormError(`Resolve the existing authorized record on ${displayDate(conflict.date)} before saving.`); return; } const affected = impact.filter(hasAttendance); if (affected.length && !window.confirm(`${affected.length} suspension date(s) affect uploaded attendance or generated records. Preserve original punches and reconcile only those dates?`)) return; await saveSuspension(input, affected.length > 0); setForm(null); await reload(); } catch (cause) { setFormError(cause instanceof Error ? cause.message : "Could not save suspension"); } finally { setBusy(false); } };
  const cancel = async (record: SuspensionRecord) => { const reason = window.prompt("Reason for cancelling upcoming suspension dates:"); if (!reason?.trim()) return; setBusy(true); try { await cancelSuspension(record.id, reason); setDetail(null); await reload(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not cancel suspension"); } finally { setBusy(false); } };
  const correctServedDate = async (record: SuspensionRecord, date: string) => {
    setCorrectionError("");
    const reason = window.prompt(`Required reason for correcting ${displayDate(date)}:`)?.trim();
    if (!reason) return;
    setBusy(true);
    try {
      const impact = await suspensionCorrectionImpact(record.id, [date]);
      const item = impact[0];
      const summary = `${displayDate(date)}: ${item.existing_records} existing generated record(s), ${item.prevented_records} prevented record(s), ${item.app_punches} APP punch(es), ${item.main_punches} MAIN punch(es).\nSource file IDs: ${item.source_files.join(", ") || "none"}.\n\nConfirm this historical correction?`;
      if (!window.confirm(summary)) return;
      await correctSuspensionDates(record.id, [date], reason, impact);
      setDetail(null);
      await reload();
    } catch (cause) { setCorrectionError(cause instanceof Error ? cause.message : "Could not correct Suspension date"); }
    finally { setBusy(false); }
  };
  const moveToTrash = async (record: SuspensionRecord) => {
    setCorrectionError("");
    const reason = window.prompt("Required reason for moving this Suspension to the Recycle Bin:")?.trim();
    if (!reason) return;
    setBusy(true);
    try {
      const dates = record.dates.filter(item => item.state === "effective").map(item => item.date);
      const impact = dates.length ? await suspensionCorrectionImpact(record.id, dates) : [];
      const summary = impact.map(item => `${displayDate(item.date)}: ${item.existing_records} suppressed, ${item.prevented_records} prevented; ${item.app_punches + item.main_punches} punch(es); sources ${item.source_files.join(", ") || "none"}`).join("\n");
      if (!window.confirm(`${summary || "No effective dates."}\n\nMove this confidential Suspension to the Recycle Bin and reconcile these dates?`)) return;
      await deleteSuspension(record.id, reason, impact);
      setDetail(null);
      await reload();
    } catch (cause) { setCorrectionError(cause instanceof Error ? cause.message : "Could not move Suspension to Recycle Bin"); }
    finally { setBusy(false); }
  };
  const setName = (key: "authorizedBy" | "approvedBy", value: string) => setForm(current => current ? { ...current, [key]: value } : current);
  const addName = (value: string) => { saveNamePreferences(addAuthorizationName(namePreferences, value)); return value.trim().replace(/\s+/g, " "); };
  const removeName = (value: string) => saveNamePreferences(hideAuthorizationName(namePreferences, value));
  const years = [...new Set(records.flatMap(record => record.dates.map(date => date.date.slice(0, 4))))].sort().reverse();
  return <div className="mx-auto max-w-7xl space-y-5 ui-fade-in-up">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold text-slate-900">Suspension</h1><p className="text-sm text-slate-500">Manage employee suspension schedules and disciplinary records.</p></div><Button type="button" size="sm" leftIcon={<Plus className="h-3.5 w-3.5"/>} onClick={() => openForm()}>New Suspension</Button></header>
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Suspension summary">{summary.map(({ label, count }, index) => { const Icon = [UserRoundX, CalendarDays, Clock3, ShieldCheck][index]; return <div key={label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm dark:border-border dark:bg-surface"><Icon className="mb-2 h-4 w-4 text-brand-600"/><strong className="block text-xl text-slate-900">{count}</strong><span className="text-xs text-slate-500">{label}</span></div>; })}</section>
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-border dark:bg-surface"><div className="grid gap-2 md:grid-cols-3 xl:grid-cols-6"><label className="relative"><Search aria-hidden="true" className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400"/><input aria-label="Search employee" placeholder="Search employee" value={search} onChange={event => setSearch(event.target.value)} className={`${inputClass} pl-8`}/></label><SearchableCombobox compact label="Company filter" placeholder="All Companies" value={company === "all" ? "All Companies" : company} options={[{ id: "all", label: "All Companies" }, ...[...new Set(available.map(person => person.employer))].map(value => ({ id: value, label: value }))]} onSelect={item => setCompany(item.id)} onClear={() => setCompany("all")}/><SearchableCombobox compact label="Department filter" placeholder="All Departments" value={department === "all" ? "All Departments" : department} options={[{ id: "all", label: "All Departments" }, ...[...new Set(available.map(person => person.department).filter((value): value is string => !!value))].map(value => ({ id: value, label: value }))]} onSelect={item => setDepartment(item.id)} onClear={() => setDepartment("all")}/><SearchableCombobox compact label="Status filter" placeholder="All Status" value={status === "all" ? "All Status" : status} options={["all", "Upcoming", "Active", "In Progress", "Completed", "Cancelled"].map(value => ({ id: value, label: value === "all" ? "All Status" : value }))} onSelect={item => setStatus(item.id)} onClear={() => setStatus("all")}/><SearchableCombobox compact label="Month filter" placeholder="All Months" value={month === "all" ? "All Months" : new Date(2026, Number(month) - 1, 1).toLocaleString("en-PH", { month: "long" })} options={[{ id: "all", label: "All Months" }, ...Array.from({ length: 12 }, (_, index) => ({ id: String(index + 1), label: new Date(2026, index, 1).toLocaleString("en-PH", { month: "long" }) }))]} onSelect={item => setMonth(item.id)} onClear={() => setMonth("all")}/><SearchableCombobox compact label="Year filter" placeholder="All Years" value={year === "all" ? "All Years" : year} options={[{ id: "all", label: "All Years" }, ...years.map(value => ({ id: value, label: value }))]} onSelect={item => setYear(item.id)} onClear={() => setYear("all")}/></div>
      <div className="mt-4 overflow-x-auto"><table className="suspension-registry-table w-full min-w-[920px] table-fixed text-left text-sm"><colgroup><col style={{ width: "28%" }}/><col style={{ width: "30%" }}/><col style={{ width: "13%" }}/><col style={{ width: "9%" }}/><col style={{ width: "13%" }}/><col style={{ width: "7%" }}/></colgroup><thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-border"><tr>{["Employee", "Suspension Schedule", "Offense", "Duration", "Status", "Actions"].map(label => <th key={label} className={`px-3 py-2.5 font-medium ${label === "Actions" ? "text-center" : ""}`}>{label === "Suspension Schedule" ? <button type="button" className="font-medium hover:text-slate-800 dark:hover:text-slate-200" onClick={() => setSort(sort === "newest" ? "oldest" : "newest")}>Suspension Schedule {sort === "newest" ? "↓" : "↑"}</button> : label}</th>)}</tr></thead><tbody>{visible.map(record => { const person = people.get(record.employeeId); const dates = record.dates.filter(item => item.state === "effective").map(item => item.date).sort(); const current = suspensionStatus(dates, !dates.length && !!record.cancelledAt, today); const consecutive = dates.length > 1 && dates.every((date, index) => index === 0 || Date.parse(`${date}T00:00:00Z`) - Date.parse(`${dates[index - 1]}T00:00:00Z`) === 86400000); const displayAsRange = dates.length > 1 && (consecutive || (record.scheduleMode === "range" && record.dates.every(item => item.state === "effective"))); const employeeDetails = [person?.position, person?.employer].filter(Boolean).join(" · "); return <tr key={record.id} className="border-b border-slate-100 transition-colors hover:bg-brand-50/40 last:border-0 dark:border-border dark:hover:bg-surface-muted"><td className="px-3 py-3 align-middle"><div className="flex min-w-0 items-center gap-2.5"><EmployeeAvatar employeeId={record.employeeId} name={person?.fullName ?? "Employee"} size="sm"/><span className="min-w-0"><strong className="block truncate font-medium text-slate-900 dark:text-slate-100">{person?.fullName ?? "Employee"}</strong><small className="block truncate text-xs text-slate-500">{employeeDetails}</small></span></div></td><td className="min-w-0 px-3 py-3 align-middle text-sm text-slate-700 dark:text-slate-300">{!dates.length ? <span className="text-slate-500">Cancelled</span> : <div className="flex min-w-0 flex-wrap gap-1">{(dates.length === 1 ? [displayDate(dates[0])] : displayAsRange ? [`${displayDate(dates[0])} ? ${displayDate(dates.at(-1)!)}`] : dates.map(displayDate)).map((dateLabel, index) => <span key={`${dateLabel}-${index}`} className="inline-flex h-6 items-center whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-medium leading-none text-slate-600 dark:border-border dark:bg-surface-muted dark:text-slate-300">{dateLabel}</span>)}</div>}</td><td className="px-3 py-3 align-middle"><div className="flex items-baseline gap-1.5"><strong className="text-sm font-semibold text-slate-800 dark:text-slate-200">{offenseLabel(record.offenseNumber).split(" ")[0]}</strong><span className="text-xs text-slate-500">Offense</span></div></td><td className="px-3 py-3 align-middle font-medium tabular-nums text-slate-700 dark:text-slate-300">{dates.length} {dates.length === 1 ? "day" : "days"}</td><td className="px-3 py-3 align-middle"><span className={`inline-flex items-center gap-2 text-xs font-medium ${statusTextTone[current]}`}><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${statusTone[current]}`}/>{current}</span></td><td className="px-3 py-3 align-middle text-center"><div className="flex justify-center"><RowActionMenu
          label={"Actions for " + (person?.fullName ?? "employee")}
          items={[
            { label: "View Details", icon: <Eye className="h-4 w-4"/>, onSelect: () => setDetail(record) },
            { label: "Edit Suspension", icon: <Pencil className="h-4 w-4"/>, onSelect: () => openForm(record) },
            { label: "Cancel Suspension", icon: <CircleX className="h-4 w-4"/>, destructive: true, disabled: busy, onSelect: () => { void cancel(record); } },
          ]}
        /></div></td></tr>; })}</tbody></table>{loading && <p className="py-8 text-center text-sm text-slate-500">Loading suspensions…</p>}{!loading && !visible.length && <p className="py-8 text-center text-sm text-slate-500">No suspensions match these filters.</p>}{error && <p role="alert" className="py-3 text-sm text-danger-600">{error.includes("does not exist") ? "Suspension is unavailable until migration 080 is reviewed and applied." : error}</p>}</div>
      <footer className="mt-3 flex items-center justify-between text-xs text-slate-500"><div>Showing {filtered.length ? (page - 1) * rows + 1 : 0}–{Math.min(page * rows, filtered.length)} of {filtered.length} <label className="ml-3">Rows <select value={rows} onChange={event => setRows(Number(event.target.value) as 10 | 25 | 50)} className="ml-1 rounded border border-slate-200 bg-white p-1 dark:border-border dark:bg-surface">{[10, 25, 50].map(value => <option key={value}>{value}</option>)}</select></label></div><div className="flex items-center gap-2"><button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-full border border-slate-200 p-1 disabled:opacity-40"><ChevronLeft className="h-4 w-4"/></button><span>{page} / {pageCount}</span><button aria-label="Next page" disabled={page >= pageCount} onClick={() => setPage(page + 1)} className="rounded-full border border-slate-200 p-1 disabled:opacity-40"><ChevronRight className="h-4 w-4"/></button></div></footer>
    </section>
    {detail && <div role="presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={event => { if (event.target === event.currentTarget) setDetail(null); }}><section role="dialog" aria-modal="true" aria-label="Suspension details" className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-border dark:bg-surface"><header className="mb-4 flex justify-between"><h2 className="text-lg font-semibold text-slate-900">Suspension Details</h2><button aria-label="Close details" onClick={() => setDetail(null)}><X className="h-4 w-4"/></button></header><div className="mb-4 flex items-center gap-3"><EmployeeAvatar employeeId={detail.employeeId} name={people.get(detail.employeeId)?.fullName ?? "Employee"}/><div><strong className="block text-slate-900">{people.get(detail.employeeId)?.fullName}</strong><span className="text-xs text-slate-500">{people.get(detail.employeeId)?.employer} · {people.get(detail.employeeId)?.department} · {people.get(detail.employeeId)?.position}</span></div></div><dl className="grid grid-cols-2 gap-3 text-sm">{[["Status", detail.status], ["Offense", offenseLabel(detail.offenseNumber)], ["Duration", `${detail.dates.filter(date => date.state === "effective").length} days`], ["Authorized By", detail.authorizedBy], ["Approved By", detail.approvedBy], ...(detail.memoReference ? [["Memo Reference No.", detail.memoReference]] : []), ["Reason", detail.reason]].map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="text-slate-900">{value}</dd></div>)}</dl><h3 className="mt-4 text-sm font-semibold">Schedule</h3><ul className="mt-2 space-y-1 text-sm">{detail.dates.sort((a,b) => a.date.localeCompare(b.date)).map(date => <li key={date.date} className="flex justify-between rounded bg-slate-50 px-2 py-1 dark:bg-surface-muted"><span>{displayDate(date.date)}</span><span>{date.state === "cancelled" ? "Cancelled" : date.date === manilaDate() ? "Today" : date.date < manilaDate() ? "Passed" : "Upcoming"}{date.reviewRequired ? " · Punch review" : ""}</span>{date.state === "effective" && <button type="button" disabled={busy} onClick={() => void correctServedDate(detail, date.date)} className="ml-2 text-xs font-medium text-brand-700 disabled:opacity-50">{date.date > manilaDate() ? "Recover" : "Correct"}</button>}</li>)}</ul>{correctionError && <p role="alert" className="mt-2 text-xs text-danger-600">{correctionError}</p>}<div className="mt-5 flex justify-end gap-2"><button onClick={() => openForm(detail)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">Edit</button><button onClick={() => void cancel(detail)} className="rounded-lg border border-danger-600 px-3 py-2 text-sm text-danger-600">Cancel upcoming</button><button disabled={busy} onClick={() => void moveToTrash(detail)} className="rounded-lg border border-danger-600 px-3 py-2 text-sm text-danger-600">Move to Recycle Bin</button></div></section></div>}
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
  </div>;
}
