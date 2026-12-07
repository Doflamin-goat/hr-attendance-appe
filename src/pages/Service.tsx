import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, MapPin, Pencil, Plus, RotateCcw, Trash2, UserRoundCheck } from "lucide-react";
import { useAuth } from "../context/useAuth";
import { useEmployees } from "../context/useEmployees";
import { useAttendance } from "../context/useAttendance";
import { EmployeeAvatar } from "../components/employees/EmployeeAvatar";
import { ServiceAnalytics } from "../components/ServiceAnalytics";
import { ServiceModal } from "../components/ServiceModal";
import { ServiceAuthorizationCombobox } from "../components/ui/ServiceAuthorizationCombobox";
import { AlertMessage, Badge, Button, Card, ConfirmModal, EmptyState, Input, PageHeader, Select, Textarea, toast } from "../components/ui";
import { cancelServiceEvent, createServiceEvent, dbTimestampToManilaInput, deleteServiceEvent, listServiceEvents, restoreCancelledServiceEvent, suggestServiceReference, updateItcServiceAuthorization, updateServiceEvent, type ServiceEvent, type ServiceEventInput, type ServiceStatus } from "../services/serviceService";
import { addAuthorizationName, emptyAuthorizationNamePreferences, hideAuthorizationName, normalizeAuthorizationName, readAuthorizationNamePreferences, rememberAuthorizationNames, serviceAuthorizationSuggestions, type AuthorizationNamePreferences } from "../utils/serviceAuthorizationNames";
import { displayOptionalValue } from "../utils/displayValues";
import { operationError } from "../utils/operationFeedback";
import { AdminOfficeFilter } from "../components/ui/AdminOfficeFilter";
import { activeAdminOffices } from "../components/ui/activeAdminOffices";

const statusLabel: Record<ServiceStatus, string> = { in_service: "In Service", completed: "Completed", cancelled: "Cancelled" };
const emptyForm = (workspace: "APP" | "WAIS"): ServiceEventInput => ({ workspace, serviceRef: "", serviceStart: "", serviceEnd: null, client: "", location: "", purpose: "", remarks: "", requestedBy: "", authorizedBy: "", approvedBy: "", status: "in_service", employeeIds: [] });
const displayRef = (value: string) => value.replace(/^SR-\d{4}-/, "SR-");
const toDisplay = (value: string | null) => value ? new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true, timeZone: "Asia/Manila" }) : "Not set";

export function Service() {
  const { user, workspace, role, adminWorkspaces, adminOffice } = useAuth();
  const { activeEmployees } = useEmployees();
  const { mainDailyAttendance, refreshAttendanceData } = useAttendance();
  const [events, setEvents] = useState<ServiceEvent[]>([]);
  const [form, setForm] = useState<ServiceEventInput | null>(null);
  const [editing, setEditing] = useState<ServiceEvent | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ServiceEvent | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<ServiceEvent | null>(null);
  const [restoreChoice, setRestoreChoice] = useState<"" | "in_service" | "completed">("");
  const [restoreError, setRestoreError] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [expandedEmployees, setExpandedEmployees] = useState<string | null>(null);
  const [expandedRemarks, setExpandedRemarks] = useState<string | null>(null);
  const [analyticsRecordIds, setAnalyticsRecordIds] = useState<string[] | null>(null);
  const [resultsView, setResultsView] = useState<{ title: string; subtitle: string; records: ServiceEvent[] } | null>(null);
  const authorizationNamesKey = user && workspace ? `watts-service-authorization-names:${user.id}:${workspace}` : null;
  const [authorizationPreferencesOverride, setAuthorizationPreferencesOverride] = useState<{ key: string; data: AuthorizationNamePreferences } | null>(null);
  const authorizationPreferences = useMemo(() => {
    if (!authorizationNamesKey) return emptyAuthorizationNamePreferences();
    if (authorizationPreferencesOverride?.key === authorizationNamesKey) return authorizationPreferencesOverride.data;
    try { return readAuthorizationNamePreferences(window.localStorage, authorizationNamesKey); }
    catch { return emptyAuthorizationNamePreferences(); }
  }, [authorizationNamesKey, authorizationPreferencesOverride]);
  const authorizationSuggestions = useMemo(() => serviceAuthorizationSuggestions(
    events.flatMap((event) => [event.requestedBy, event.authorizedBy, event.approvedBy]),
    authorizationPreferences,
  ), [events, authorizationPreferences]);
  const updateAuthorizationPreferences = (data: AuthorizationNamePreferences) => {
    if (!authorizationNamesKey) return;
    setAuthorizationPreferencesOverride({ key: authorizationNamesKey, data });
    try { window.localStorage.setItem(authorizationNamesKey, JSON.stringify(data)); }
    catch { /* Suggestions remain usable for this page session. */ }
  };
  const addAuthorizationSuggestion = (name: string) => {
    const existing = authorizationSuggestions.find((item) => normalizeAuthorizationName(item) === normalizeAuthorizationName(name));
    updateAuthorizationPreferences(addAuthorizationName(authorizationPreferences, existing ?? name));
    return existing ?? name.trim().replace(/\s+/g, " ");
  };
  const removeAuthorizationSuggestion = (name: string) => updateAuthorizationPreferences(hideAuthorizationName(authorizationPreferences, name));
  const canManage = role === "HR" && Boolean(workspace);
  const canAdminEditAuthorization = role === "Admin" && adminWorkspaces.includes("APP");
  const adminAuthorizationOnly = canAdminEditAuthorization && editing?.workspace === "APP";
  const serviceEmployees = useMemo(() => activeEmployees.filter((employee) => employee.workspace === workspace && employee.hrScope === (workspace === "WAIS" ? "MAIN" : "ITC") && !employee.isDeleted && employee.employmentStatus === "active"), [activeEmployees, workspace]);
  const employeeById = useMemo(() => new Map(activeEmployees.map((employee) => [employee.id, employee])), [activeEmployees]);
  const attendanceContext = useMemo(() => {
    if (!form || workspace !== "WAIS" || form.employeeIds.length !== 1 || !form.serviceStart) return null;
    return mainDailyAttendance.find((record) => record.employeeId === form.employeeIds[0] && record.workDate === form.serviceStart.slice(0, 10)) ?? null;
  }, [form, mainDailyAttendance, workspace]);

  const refresh = useCallback(async () => {
    if (!workspace) return;
    try { const latest = (await Promise.all(activeAdminOffices(role === "Admin" ? adminWorkspaces : [workspace], role === "Admin" ? adminOffice : workspace).map(listServiceEvents))).flat(); setEvents(latest); return latest; } catch (error) { toast.error("Service records unavailable", operationError(error, "load Service records")); }
  }, [workspace, role, adminWorkspaces, adminOffice]);
  useEffect(() => { void refresh(); }, [refresh]);
  if (!workspace) return <EmptyState title="Workspace unavailable" description="Your attendance workspace could not be determined." bordered />;

  const save = async () => {
    if (!form || (!adminAuthorizationOnly && (form.employeeIds.length === 0 || !form.serviceStart))) return;
    try {
      if (adminAuthorizationOnly && editing) await updateItcServiceAuthorization(editing.id, form);
      else if (editing) await updateServiceEvent(editing.id, form);
      else await createServiceEvent(form);
      updateAuthorizationPreferences(rememberAuthorizationNames(authorizationPreferences, [form.requestedBy, form.authorizedBy, form.approvedBy]));
      toast.success(editing ? "Service record updated" : "Service record created", "The Service schedule is saved. Review affected attendance if dates or employees changed.");
      setForm(null); setEditing(null);
      const [latest] = adminAuthorizationOnly ? [await refresh()] : await Promise.all([refresh(), refreshAttendanceData()]);
      if (latest) setAnalyticsRecordIds(null);
    }
    catch (error) { toast.error("Service not saved", operationError(error, "save this Service record")); }
  };
  const startEdit = (event: ServiceEvent) => { if (!canManage && !(role === "Admin" && adminWorkspaces.includes("APP") && event.workspace === "APP")) return; setResultsView(null); setEditing(event); setForm({ workspace: event.workspace, serviceRef: event.serviceRef, serviceStart: dbTimestampToManilaInput(event.serviceStart), serviceEnd: event.serviceEnd ? dbTimestampToManilaInput(event.serviceEnd) : null, client: event.client, location: event.location, purpose: event.purpose, remarks: event.remarks, requestedBy: event.requestedBy, authorizedBy: event.authorizedBy, approvedBy: event.approvedBy, status: event.status, employeeIds: event.employeeIds }); };
  const close = async (event: ServiceEvent) => { try { await cancelServiceEvent(event.id, workspace); setResultsView(null); toast.success("Service record cancelled", "The Service schedule was cancelled. Review affected attendance if needed."); await refresh(); if (workspace === "WAIS") await refreshAttendanceData(); } catch (error) { toast.error("Service not cancelled", operationError(error, "cancel this Service record")); } };
  const confirmDelete = async () => { if (!deleteTarget) return; setDeleting(true); setDeleteError(""); try { await deleteServiceEvent(deleteTarget.id, workspace); setDeleteTarget(null); setResultsView(null); toast.success("Service record deleted"); await refresh(); if (workspace === "WAIS") await refreshAttendanceData(); } catch (error) { setDeleteError(operationError(error, "delete this Service record")); } finally { setDeleting(false); } };
  const confirmRestore = async () => {
    if (!restoreTarget) return;
    if (!restoreChoice) { setRestoreError("Choose In Service or Completed."); return; }
    setRestoring(true); setRestoreError("");
    try { await restoreCancelledServiceEvent(restoreTarget.id, workspace, restoreChoice); }
    catch (error) { setRestoreError(operationError(error, "restore this Service record")); setRestoring(false); return; }
    setRestoring(false); setRestoreTarget(null);
    toast.success("Service record restored");
    const latest = await refresh();
    if (latest) setResultsView(previous => previous ? { ...previous, title: previous.title === "Cancelled Services" ? "Service Records" : previous.title,
      records: previous.records.map(record => latest.find(item => item.id === record.id) ?? record) } : null);
    if (workspace === "WAIS") {
      try { await refreshAttendanceData(); }
      catch (error) { toast.error("Attendance refresh failed", operationError(error, "refresh attendance")); }
    }
  };
  const startNew = async () => { try { setEditing(null); setForm({ ...emptyForm(workspace), serviceRef: await suggestServiceReference(workspace) }); } catch (error) { toast.error("Service reference unavailable", operationError(error, "load a Service reference")); } };
  const renderServiceRows = (items: ServiceEvent[]) => <div className="divide-y divide-slate-100">{items.map((event) => { const shown = event.employeeIds.slice(0, 3); const more = Math.max(0, event.employeeIds.length - shown.length); return <div key={event.id} className="grid gap-4 px-5 py-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.35fr)_minmax(0,1.05fr)_minmax(0,1.25fr)_minmax(0,1.35fr)] lg:items-start"><div className="min-w-0"><p className="font-semibold text-slate-900">{displayRef(event.serviceRef)} · {event.workspace === "WAIS" ? "Main Office" : "ITC Plant"}</p><div className="mt-3 space-y-2 text-xs text-slate-600"><div><p className="font-semibold uppercase tracking-wide text-slate-400">Service Start</p><p className="mt-0.5 break-words">{toDisplay(event.serviceStart)}</p></div><div><p className="font-semibold uppercase tracking-wide text-slate-400">Service End</p><p className="mt-0.5 break-words">{event.serviceEnd ? toDisplay(event.serviceEnd) : "In Service"}</p></div></div></div><div className="min-w-0"><p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Employees</p><div className="space-y-1.5">{shown.map((id) => <div key={id} className="flex min-w-0 items-center gap-2"><EmployeeAvatar employeeId={id} name={employeeById.get(id)?.fullName ?? id} profilePhotoPath={employeeById.get(id)?.profilePhotoPath} size="sm" /><span className="truncate text-sm text-slate-700">{employeeById.get(id)?.fullName ?? id}</span></div>)}{more > 0 && <div className="relative"><button type="button" className="pl-10 text-xs font-medium text-brand-700 hover:underline" onClick={() => setExpandedEmployees(expandedEmployees === event.id ? null : event.id)}>+{more} more</button>{expandedEmployees === event.id && <div className="absolute left-0 top-7 z-20 w-64 rounded-lg border border-slate-200 bg-white p-3 shadow-lg"><p className="mb-2 text-xs font-semibold text-slate-500">Employees In Service</p><div className="space-y-2">{event.employeeIds.slice(3).map((id) => <div key={id} className="flex items-center gap-2"><EmployeeAvatar employeeId={id} name={employeeById.get(id)?.fullName ?? id} profilePhotoPath={employeeById.get(id)?.profilePhotoPath} size="sm" /><span className="text-sm text-slate-700">{employeeById.get(id)?.fullName ?? id}</span></div>)}</div></div>}</div>}</div></div><div className="min-w-0 text-sm text-slate-700"><p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Client</p><p className="truncate">{event.client || "Not recorded"}</p><p className="mt-3 mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Location</p><p className="flex items-start gap-1"><MapPin className="mt-0.5 h-3.5 w-3.5 flex-none text-brand-600" />{event.location || "Not recorded"}</p></div><div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Service Type</p><p className="mt-1 text-sm text-slate-700">{event.purpose || "Not recorded"}</p><p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Status</p><Badge tone={event.status === "completed" ? "success" : event.status === "cancelled" ? "danger" : "warning"}>{statusLabel[event.status]}</Badge><p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Remarks</p><div className="mt-1"><p className={expandedRemarks === event.id ? "whitespace-pre-wrap break-words text-sm text-slate-600" : "line-clamp-2 whitespace-pre-wrap break-words text-sm text-slate-600"} title={event.remarks}>{event.remarks || "None"}</p>{event.remarks.length > 120 && <button type="button" className="mt-1 text-xs font-medium text-brand-700 hover:underline" onClick={() => setExpandedRemarks(expandedRemarks === event.id ? null : event.id)} aria-expanded={expandedRemarks === event.id}>{expandedRemarks === event.id ? "Show Less" : "View More"}</button>}</div></div><div className="min-w-0 text-sm text-slate-700"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Authorization</p><dl className="mt-2 space-y-2"><div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Requested By</dt><dd className="break-words">{displayOptionalValue(event.requestedBy)}</dd></div><div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Authorized By</dt><dd className="break-words">{displayOptionalValue(event.authorizedBy)}</dd></div><div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Approved By</dt><dd className="break-words">{displayOptionalValue(event.approvedBy)}</dd></div></dl></div><div className="flex flex-wrap justify-end gap-2 lg:col-start-5 lg:col-end-6">{(canManage || (canAdminEditAuthorization && event.workspace === "APP")) && <Button size="sm" variant="secondary" leftIcon={<Pencil className="h-3.5 w-3.5" />} onClick={() => startEdit(event)}>Edit</Button>}{canManage && event.status !== "cancelled" && <Button size="sm" variant="secondary" leftIcon={<Ban className="h-3.5 w-3.5" />} onClick={() => void close(event)}>Cancel</Button>}{canManage && event.status === "cancelled" && <Button size="sm" variant="secondary" leftIcon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => { setRestoreTarget(event); setRestoreChoice(""); setRestoreError(""); }}>Restore</Button>}{canManage && <Button size="sm" variant="danger" leftIcon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => { setResultsView(null); setDeleteError(""); setDeleteTarget(event); }}>Delete</Button>}</div></div>; })}</div>;

  return <div className="space-y-6">
    <PageHeader title="Service" description={`${role === "Admin" && adminWorkspaces.length > 1 ? "Authorized offices" : workspace === "WAIS" ? "MAIN Office" : "ITC Plant"} service records and field assignments.`} actions={canManage ? <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => void startNew()}>New Service</Button> : <AdminOfficeFilter />} />
    {form && (canManage || adminAuthorizationOnly) && <ServiceModal title={editing ? "Edit Service" : "New Service"} onClose={() => { setForm(null); setEditing(null); }}><Card><div className="flex items-center justify-between gap-3"><div><p className="text-sm text-slate-500">{adminAuthorizationOnly ? "Service information is read-only. Edit authorization names below." : workspace === "WAIS" ? "Select employees. Saving reevaluates generated attendance within the Service period." : "Select one or more employees. MAIN attendance is updated only when a WAIS service is completed."}</p></div><Button variant="ghost" onClick={() => { setForm(null); setEditing(null); }}>Cancel</Button></div>
      <div className="mt-5 space-y-6">
        <section className="rounded-xl border border-slate-200 p-4 sm:p-5"><h3 className="text-sm font-semibold text-slate-900">Service Information</h3><div className="mt-4 space-y-4"><div className="grid gap-4 md:grid-cols-2"><Input label="Service Reference" disabled={adminAuthorizationOnly} value={form.serviceRef} onChange={(e) => setForm({ ...form, serviceRef: e.target.value })} placeholder="SR-0001" /><Select label="Status" disabled={adminAuthorizationOnly} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ServiceStatus })}><option value="in_service">In Service</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></Select></div><div className="grid gap-4 md:grid-cols-2"><Input label="Service Start" required={canManage} disabled={adminAuthorizationOnly} type="datetime-local" value={form.serviceStart} onChange={(e) => setForm({ ...form, serviceStart: e.target.value })} /><Input label="Service End" disabled={adminAuthorizationOnly} type="datetime-local" value={form.serviceEnd ?? ""} onChange={(e) => setForm({ ...form, serviceEnd: e.target.value || null })} /></div><div className="grid gap-4 md:grid-cols-2"><Input label="Client" disabled={adminAuthorizationOnly} value={form.client} onChange={(e) => setForm({ ...form, client: e.target.value })} /><Input label="Location" disabled={adminAuthorizationOnly} leftIcon={<MapPin className="h-4 w-4" />} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></div><div className="grid gap-4 md:grid-cols-2"><Input label="Service Type" disabled={adminAuthorizationOnly} value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} /><Textarea label="Remarks" disabled={adminAuthorizationOnly} rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div></div></section>
        <section className="rounded-xl border border-slate-200 p-4 sm:p-5"><h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><UserRoundCheck className="h-4 w-4 text-slate-500" />Service Authorization</h3><div className="mt-4 grid gap-4 md:grid-cols-3">{([ ["requestedBy", "Requested By"], ["authorizedBy", "Authorized By"], ["approvedBy", "Approved By"] ] as const).map(([field, label]) => <ServiceAuthorizationCombobox key={field} label={label} value={form[field]} options={authorizationSuggestions} onChange={(value) => setForm({ ...form, [field]: value })} onCreate={(value) => setForm({ ...form, [field]: addAuthorizationSuggestion(value) })} onRemove={removeAuthorizationSuggestion} />)}</div></section>
        <div className="md:col-span-2"><p className="mb-2 text-sm font-medium text-slate-700">Employees In Service <span aria-hidden="true" className="text-danger-600">*</span></p><div className="grid max-h-52 gap-2 overflow-y-auto rounded-lg border border-slate-200 p-3 sm:grid-cols-2">{serviceEmployees.map((employee) => <label key={employee.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-slate-700 hover:bg-slate-50"><EmployeeAvatar employeeId={employee.id} name={employee.fullName} profilePhotoPath={employee.profilePhotoPath} size="sm" /><span className="min-w-0 flex-1 truncate">{employee.fullName}</span><input type="checkbox" disabled={adminAuthorizationOnly} checked={form.employeeIds.includes(employee.id)} onChange={(e) => setForm({ ...form, employeeIds: e.target.checked ? [...form.employeeIds, employee.id] : form.employeeIds.filter((id) => id !== employee.id) })} /></label>)}</div>{attendanceContext && <div className="mt-3 rounded-lg border border-brand-100 bg-brand-50/50 p-3 text-sm text-slate-700"><p className="font-medium text-slate-900">MAIN attendance context</p><p className="mt-1">First In: {attendanceContext.firstIn ?? "Not recorded"}  Ãƒâ€šÃ‚Â·  Last biometric out: {attendanceContext.biometricLastOut ?? "Not recorded"}  Ãƒâ€šÃ‚Â·  Source: {attendanceContext.checkoutSource ?? "Not recorded"}</p></div>}</div>
      </div><div className="mt-5 flex justify-end"><Button onClick={() => void save()} disabled={!adminAuthorizationOnly && (!form.serviceStart || form.employeeIds.length === 0)}>{adminAuthorizationOnly ? "Save Authorization" : "Save Service Record"}</Button></div>
    </Card></ServiceModal>}
    <ServiceAnalytics events={events} employeeById={employeeById} onViewRecords={setAnalyticsRecordIds} selectedRecordIds={analyticsRecordIds} onOpenResults={(title, records, subtitle) => setResultsView({ title, records, subtitle: subtitle ?? `${records.length} record${records.length === 1 ? "" : "s"}` })} />
    {resultsView && <ServiceModal title={resultsView.title} subtitle={resultsView.subtitle} onClose={() => setResultsView(null)} suspendEscape={Boolean(deleteTarget || restoreTarget)}>{resultsView.records.length ? renderServiceRows(resultsView.records) : <p className="py-10 text-center text-sm text-slate-500">No matching Service records.</p>}</ServiceModal>}
    <ConfirmModal open={Boolean(restoreTarget)} title="Restore Service" tone="primary" confirmLabel="Restore Service" loading={restoring}
      description={<span className="block space-y-3">
        <span className="block">Service Reference: <strong>{restoreTarget && displayRef(restoreTarget.serviceRef)}</strong></span>
        <span className="block">Current Status: <strong>Cancelled</strong></span>
        <label className="block font-medium text-slate-700">Restore As <span aria-hidden="true" className="text-danger-600">*</span>
          <select required value={restoreChoice} onChange={event => { setRestoreChoice(event.target.value as typeof restoreChoice); setRestoreError(""); }} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500">
            <option value="">Select status</option><option value="in_service">In Service</option><option value="completed">Completed</option>
          </select>
        </label>
        {restoreError && <span className="block text-sm text-danger-700" role="alert">{restoreError}</span>}
      </span>}
      onConfirm={() => void confirmRestore()} onCancel={() => { if (!restoring) { setRestoreTarget(null); setRestoreError(""); } }} />
    {workspace === "WAIS" && mainDailyAttendance.length > 0 && <p className="text-xs text-slate-500">Service coverage automatically reevaluates generated attendance. Raw biometric punches remain preserved.</p>}
    <ConfirmModal open={Boolean(deleteTarget)} title="Delete Service Record?" description={<div>{deleteTarget && <><p className="font-semibold">{displayRef(deleteTarget.serviceRef)}</p><p className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Service Start</p><p>{toDisplay(deleteTarget.serviceStart)}</p><p className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Service End</p><p>{toDisplay(deleteTarget.serviceEnd)}</p><p className="mt-3">This will remove the Service record from the active list{workspace === "WAIS" ? ". WAIS Service attendance effects will be safely reconciled first." : " and move it to the Recycle Bin."}</p></>}{deleteError && <div className="mt-3"><AlertMessage tone="error" title="Delete failed" message={deleteError} /></div>}</div>} confirmLabel="Delete Service" tone="danger" loading={deleting} onConfirm={() => void confirmDelete()} onCancel={() => { if (!deleting) { setDeleteTarget(null); setDeleteError(""); } }} />
  </div>;
}
