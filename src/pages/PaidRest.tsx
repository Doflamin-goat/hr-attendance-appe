import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { BedDouble, Plus } from "lucide-react";
import { useAuth } from "../context/useAuth";
import { useEmployees } from "../context/useEmployees";
import { EmployeeAvatar } from "../components/employees/EmployeeAvatar";
import { ServiceModal } from "../components/ServiceModal";
import { AlertMessage, Badge, Button, Card, ConfirmModal, EmptyState, Input, PageHeader, Select, Textarea, toast } from "../components/ui";
import { listServiceEvents, type ServiceEvent, type ServiceWorkspace } from "../services/serviceService";
import { cancelPaidRestGroup, createPaidRestRecords, eligiblePaidRestDate, listPaidRestLinkedHalfDayIds, listPaidRestRecords, updatePaidRestRecord, type PaidRestRecord } from "../services/paidRestService";
import { paidRestSelection } from "../utils/paidRestSelection";
import { displayOptionalValue } from "../utils/displayValues";
import { operationError } from "../utils/operationFeedback";

import { paidRestDefaultTimes, validPaidRestTimes } from "../utils/paidRestTime";

type Form = { serviceId: string; employeeIds: string[]; restDate: string; restStart: string; restEnd: string; remarks: string; editingId?: string };
const message = (error: unknown) => operationError(error, "complete this Paid Rest action");
const dateLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "Asia/Manila" });

export function PaidRest() {
  const { workspace, role, user } = useAuth();
  if (!workspace) return <EmptyState title="Workspace unavailable" description="Your attendance workspace could not be determined." bordered />;
  return <PaidRestWorkspace key={`${workspace}:${role}:${user?.id ?? ""}`} workspace={workspace} role={role} />;
}

function PaidRestWorkspace({ workspace, role }: { workspace: ServiceWorkspace; role: string | null }) {
  const serviceListId = useId();
  const mounted = useRef(true);
  const loadVersion = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; loadVersion.current += 1; }; }, []);
  const { employees, error: employeesError } = useEmployees();
  const [events, setEvents] = useState<ServiceEvent[]>([]);
  const [records, setRecords] = useState<PaidRestRecord[]>([]);
  const [linkedHalfDays, setLinkedHalfDays] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [formError, setFormError] = useState("");
  const [pendingSave, setPendingSave] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<PaidRestRecord | null>(null);
  const [revokeError, setRevokeError] = useState("");
  const [search, setSearch] = useState("");
  const [serviceSearch, setServiceSearch] = useState("");
  const [serviceOptionsOpen, setServiceOptionsOpen] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [month, setMonth] = useState("");
  const [year, setYear] = useState("");
  const [expandedEmployees, setExpandedEmployees] = useState<string | null>(null);
  const canManage = role === "HR" && Boolean(workspace);
  const employeeById = useMemo(() => new Map(employees.filter(e => e.workspace === workspace).map(e => [e.id, e])), [employees, workspace]);
  const eventById = useMemo(() => new Map(events.map(e => [e.id, e])), [events]);
  const eligible = useMemo(() => events.filter(e => eligiblePaidRestDate(e)), [events]);
  const serviceLabel = (event: ServiceEvent) => `${event.serviceRef} — ${dateLabel(eligiblePaidRestDate(event) ?? "")} — ${event.client || "No client"}`;
  const matchingServices = eligible.filter(event => `${event.serviceRef} ${event.client} ${event.location} ${eligiblePaidRestDate(event)} ${dateLabel(eligiblePaidRestDate(event) ?? "")}`.toLowerCase().includes(serviceSearch.toLowerCase()));
  const selectedService = events.find(e => e.id === form?.serviceId);
  const refresh = useCallback(async () => {
    if (!mounted.current) return;
    const version = ++loadVersion.current;
    setLoading(true); setLoadError("");
    try {
      const [nextEvents, nextRecords] = await Promise.all([listServiceEvents(workspace), listPaidRestRecords(workspace)]);
      const nextLinkedHalfDays = await listPaidRestLinkedHalfDayIds(workspace, nextRecords.filter(record => record.status === "active").map(record => record.id));
      if (!mounted.current || version !== loadVersion.current) return;
      setEvents(nextEvents); setRecords(nextRecords); setLinkedHalfDays(nextLinkedHalfDays);
    } catch (error) { if (mounted.current && version === loadVersion.current) setLoadError(message(error)); }
    finally { if (mounted.current && version === loadVersion.current) setLoading(false); }
  }, [workspace]);
  useEffect(() => { setEvents([]); setRecords([]); setForm(null); void refresh(); }, [refresh]);
  const groups = useMemo(() => {
    const grouped = new Map<string, PaidRestRecord[]>();
    for (const record of records) {
      if (record.status !== "active") continue;
      const key = `${record.serviceEventId}:${record.restDate}`;
      grouped.set(key, [...(grouped.get(key) ?? []), record]);
    }
    return [...grouped.entries()].map(([key, members]) => ({ key, members, first: members[0] }));
  }, [records]);
  const visible = groups.filter(group => {
    const record = group.first;
    const text = [eventById.get(record.serviceEventId)?.serviceRef, ...group.members.map(member => employeeById.get(member.employeeId)?.fullName), ...group.members.map(member => member.remarks)].join(" ").toLowerCase();
    return text.includes(search.toLowerCase()) && (!month || record.restDate.slice(5, 7) === month) && (!year || record.restDate.slice(0, 4) === year);
  });
  const years = [...new Set(groups.map(group => group.first.restDate.slice(0, 4)))].sort().reverse();
  const chooseService = (id: string) => {
    const event = eventById.get(id);
    const restDate = event ? eligiblePaidRestDate(event) ?? "" : "";
    const defaults = paidRestDefaultTimes(restDate);
    setForm({ serviceId: id, employeeIds: [], restDate, restStart: defaults.start, restEnd: defaults.end, remarks: form?.remarks ?? "" });
    if (event) setServiceSearch(serviceLabel(event));
    setServiceOptionsOpen(false);
    setEmployeeSearch(""); setFormError(""); setPendingSave(null);
  };
  const closeForm = () => {
    if (saving) return;
    setPendingSave(null); setForm(null); setFormError(""); setServiceOptionsOpen(false); setServiceSearch(""); setEmployeeSearch("");
  };
  const requestSave = () => {
    if (!form || !selectedService || !canManage || saving) return;
    if (form.restDate !== eligiblePaidRestDate(selectedService)) { setFormError("Rest date must match the eligible Service end date."); return; }
    if (!validPaidRestTimes(form.restDate, form.restStart, form.restEnd)) { setFormError("Enter a valid morning Rest Start and Rest End, with Start before End."); return; }
    try {
      const employeeIds = paidRestSelection(selectedService.employeeIds, form.employeeIds);
      setFormError("");
      setPendingSave({ ...form, employeeIds });
    } catch (error) { setFormError(message(error)); }
  };
  const save = async () => {
    if (!mounted.current || !pendingSave || !canManage || saving) return;
    const event = eventById.get(pendingSave.serviceId);
    if (!event || pendingSave.restDate !== eligiblePaidRestDate(event)) { setPendingSave(null); setFormError("The selected Service is no longer eligible for this rest date."); return; }
    let employeeIds: string[];
    try { employeeIds = paidRestSelection(event.employeeIds, pendingSave.employeeIds); }
    catch (error) { setPendingSave(null); setFormError(message(error)); return; }
    setSaving(true); setFormError("");
    try {
      if (pendingSave.editingId) await updatePaidRestRecord(pendingSave.editingId, employeeIds, pendingSave.restDate, pendingSave.restStart, pendingSave.restEnd, pendingSave.remarks);
      else await createPaidRestRecords(pendingSave.serviceId, employeeIds, pendingSave.restDate, pendingSave.restStart, pendingSave.restEnd, pendingSave.remarks);
      if (!mounted.current) return;
      toast.success(pendingSave.editingId ? "Paid Rest updated" : "Paid Rest saved"); setPendingSave(null); setForm(null); setFormError(""); setServiceOptionsOpen(false); setServiceSearch(""); setEmployeeSearch(""); await refresh();
    } catch (error) { if (mounted.current) { setPendingSave(null); setFormError(message(error)); } }
    finally { if (mounted.current) setSaving(false); }
  };
  const cancelGroup = async () => {
    if (!mounted.current || !revokeTarget || !canManage || saving || !records.some(record => record.id === revokeTarget.id && record.status === "active")) return;
    setSaving(true); setRevokeError("");
    try { await cancelPaidRestGroup(revokeTarget.id); if (!mounted.current) return; toast.success("Paid Rest cancelled"); setRevokeTarget(null); await refresh(); }
    catch (error) { if (mounted.current) setRevokeError(message(error)); }
    finally { if (mounted.current) setSaving(false); }
  };
  if (!workspace) return <EmptyState title="Workspace unavailable" description="Your attendance workspace could not be determined." bordered />;
  return <div className="space-y-6">
    <PageHeader title="Paid Rest" description="Morning paid rest after eligible overnight Service assignments." actions={canManage ? <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} disabled={loading || Boolean(loadError)} onClick={() => { setForm({ serviceId: "", employeeIds: [], restDate: "", restStart: "", restEnd: "", remarks: "" }); setPendingSave(null); setServiceOptionsOpen(false); setServiceSearch(""); setEmployeeSearch(""); setFormError(""); }}>New Paid Rest</Button> : undefined} />
    {loadError && <AlertMessage tone="error" title="Could not load Paid Rest" message={<div>{loadError}<div className="mt-2"><Button size="sm" variant="secondary" onClick={() => void refresh()}>Retry</Button></div></div>} />}
    {form && canManage && <ServiceModal title={form.editingId ? "Edit Paid Rest" : "New Paid Rest"} subtitle="Morning paid rest after an eligible overnight Service assignment." onClose={closeForm} suspendEscape={Boolean(pendingSave)}>
      <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <div className="relative" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setServiceOptionsOpen(false); }}>
            <label htmlFor={serviceListId} className="mb-1.5 block text-sm font-medium text-slate-700">Service Reference <span aria-hidden="true" className="text-danger-600">*</span></label>
            <input id={serviceListId} role="combobox" aria-expanded={serviceOptionsOpen} aria-controls={`${serviceListId}-options`} aria-autocomplete="list" value={serviceSearch} disabled={Boolean(form.editingId) || saving} placeholder="Search reference, client, location or date" onFocus={() => setServiceOptionsOpen(true)} onChange={event => { setServiceSearch(event.target.value); setServiceOptionsOpen(true); if (form.serviceId) setForm({ ...form, serviceId: "", employeeIds: [], restDate: "", restStart: "", restEnd: "" }); }} onKeyDown={event => { if (event.key === "Escape") setServiceOptionsOpen(false); if (event.key === "ArrowDown" && matchingServices.length) { event.preventDefault(); document.getElementById(`${serviceListId}-option-0`)?.focus(); } }} className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
            {serviceOptionsOpen && !form.editingId && <div id={`${serviceListId}-options`} role="listbox" className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">{matchingServices.map((event, index) => <button id={`${serviceListId}-option-${index}`} key={event.id} type="button" role="option" aria-selected={event.id === form.serviceId} onMouseDown={mouseEvent => mouseEvent.preventDefault()} onClick={() => chooseService(event.id)} onKeyDown={keyEvent => { if (keyEvent.key === "Escape") { setServiceOptionsOpen(false); document.getElementById(serviceListId)?.focus(); } }} className="block w-full px-3 py-2 text-left text-sm text-slate-700 hover:bg-brand-50 focus:bg-brand-50">{serviceLabel(event)}</button>)}{matchingServices.length === 0 && <p className="px-3 py-2 text-sm text-slate-500">No eligible Service matches.</p>}</div>}
          </div>
          <p className="text-xs text-slate-500">Completed overnight Services ending before 8:00 AM Manila time qualify, except Sundays.</p>
        </div>
        <div className="space-y-3"><Input label="Rest Date" type="date" value={form.restDate} readOnly /><p className="text-xs text-slate-500">Derived from the selected Service end date.</p></div>
      </div>
      <div className="grid gap-4 md:grid-cols-2"><Input label="Rest Start" required type="time" value={form.restStart} disabled={saving || !selectedService} onChange={event => setForm({ ...form, restStart: event.target.value })} /><Input label="Rest End" required type="time" value={form.restEnd} disabled={saving || !selectedService} onChange={event => setForm({ ...form, restEnd: event.target.value })} /></div>
      {form.restStart && form.restEnd && <p className="text-sm text-slate-600">Paid Rest: {form.restStart}–{form.restEnd}</p>}
      <div><h3 className="text-sm font-semibold text-slate-900">Assigned Employees <span aria-hidden="true" className="text-danger-600">*</span></h3><p className="mt-1 text-xs text-slate-500">Select employees who will receive paid rest.</p>{employeesError && <p className="mt-2 text-sm text-danger-700">{employeesError}</p>}<div className="mt-3"><Input label="Search assigned employees" value={employeeSearch} disabled={saving} onChange={e => setEmployeeSearch(e.target.value)} /></div><div className="mt-2 max-h-64 overflow-auto rounded-lg border border-slate-200 p-2">{!selectedService ? <p className="p-2 text-sm text-slate-500">Choose a Service first.</p> : selectedService.employeeIds.filter(id => (employeeById.get(id)?.fullName ?? id).toLowerCase().includes(employeeSearch.toLowerCase())).map(id => { const employee = employeeById.get(id); return <label key={id} className="flex cursor-pointer items-center gap-3 rounded-lg p-2 text-sm text-slate-700 hover:bg-slate-50"><EmployeeAvatar employeeId={id} name={employee?.fullName ?? "Employee unavailable"} profilePhotoPath={employee?.profilePhotoPath} size="sm" /><span className="min-w-0 flex-1 break-words">{employee?.fullName ?? "Employee unavailable"}</span><input type="checkbox" disabled={saving || !employee} checked={form.employeeIds.includes(id)} onChange={e => setForm({ ...form, employeeIds: e.target.checked ? [...form.employeeIds, id] : form.employeeIds.filter(value => value !== id) })} /></label>; })}</div></div>
      <div><Textarea label="Remarks" value={form.remarks} disabled={saving} onChange={e => setForm({ ...form, remarks: e.target.value })} /></div>{formError && <div><AlertMessage tone="error" message={formError} /></div>}<div className="flex justify-end gap-2"><Button variant="secondary" disabled={saving} onClick={closeForm}>Cancel</Button><Button disabled={saving || !form.serviceId || !form.restDate || !form.employeeIds.length} onClick={requestSave}>Save Paid Rest</Button></div>
      </div>
    </ServiceModal>}
    <Card padded={false}><div className="grid gap-3 border-b border-slate-200 p-5 sm:grid-cols-[1fr_150px_140px]"><Input label="Search records" placeholder="Employee, Service or remarks" value={search} onChange={e => setSearch(e.target.value)} /><Select label="Month" value={month} onChange={e => setMonth(e.target.value)}><option value="">All months</option>{Array.from({ length: 12 }, (_, i) => <option key={i} value={String(i + 1).padStart(2, "0")}>{new Date(2026, i, 1).toLocaleString("en-US", { month: "long" })}</option>)}</Select><Select label="Year" value={year} onChange={e => setYear(e.target.value)}><option value="">All years</option>{years.map(value => <option key={value} value={value}>{value}</option>)}</Select></div>
      {loading ? <p className="p-6 text-sm text-slate-500">Loading Paid Rest records…</p> : loadError ? <p className="p-6 text-sm text-slate-500">Records could not be loaded.</p> : visible.length === 0 ?
        <EmptyState icon={<BedDouble className="h-6 w-6" />} title="No Paid Rest records" description="No records match the current filters." /> :
        <div className="divide-y divide-slate-100">
          {visible.map(({ key, members, first }) => {
            const event = eventById.get(first.serviceEventId);
            const shown = expandedEmployees === key ? members : members.slice(0, 3);
            const more = members.length - 3;
            const period = members.every(row => row.restStart === first.restStart && row.restEnd === first.restEnd)
              ? `${first.restStart || paidRestDefaultTimes(first.restDate).start}–${first.restEnd || paidRestDefaultTimes(first.restDate).end}` : "Varies by employee";
            const remarks = [...new Set(members.map(row => row.remarks).filter(Boolean))].join("; ");
            const reviewRequired = members.some(row => row.afternoonReviewRequired && (workspace === "WAIS" || !linkedHalfDays.has(row.id)));
            return <article key={key} className="grid min-w-0 gap-4 p-5 lg:grid-cols-[minmax(150px,1fr)_minmax(220px,1.3fr)_minmax(140px,1fr)_minmax(130px,0.8fr)_minmax(120px,0.8fr)] lg:items-start">
              <div className="min-w-0"><p className="font-semibold text-slate-900">{event?.serviceRef ?? "Service unavailable"}</p><p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Rest Date</p><p className="text-sm text-slate-700">{dateLabel(first.restDate)}</p><p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Paid Rest Period</p><p className="break-words text-sm text-slate-700">{period}</p></div>
              <div className="min-w-0"><p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Employees</p><div className="space-y-1.5">{shown.map(row => { const employee = employeeById.get(row.employeeId); return <div key={row.id} className="flex min-w-0 items-center gap-2"><EmployeeAvatar employeeId={row.employeeId} name={employee?.fullName ?? "Employee unavailable"} profilePhotoPath={employee?.profilePhotoPath} size="sm" /><span className="min-w-0 break-words text-sm text-slate-700">{employee?.fullName ?? "Employee unavailable"}</span></div>; })}</div>{more > 0 && <button type="button" className="mt-2 text-xs font-medium text-brand-700 hover:underline" onClick={() => setExpandedEmployees(expandedEmployees === key ? null : key)} aria-expanded={expandedEmployees === key}>{expandedEmployees === key ? "Show less" : `+${more} more`}</button>}</div>
              <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Status</p><Badge tone="success">Active</Badge>{reviewRequired && <p className="mt-2 text-xs text-amber-700">HR review needed for afternoon attendance</p>}</div>
              <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Remarks</p><p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-600">{displayOptionalValue(remarks)}</p></div>
              {canManage && <div className="flex flex-wrap gap-2 lg:justify-end"><Button size="sm" variant="secondary" disabled={saving || !eligible.some(e => e.id === first.serviceEventId)} onClick={() => { setForm({ serviceId: first.serviceEventId, employeeIds: members.map(row => row.employeeId), restDate: first.restDate, restStart: first.restStart || paidRestDefaultTimes(first.restDate).start, restEnd: first.restEnd || paidRestDefaultTimes(first.restDate).end, remarks: first.remarks, editingId: first.id }); setPendingSave(null); setServiceOptionsOpen(false); setServiceSearch(event ? serviceLabel(event) : "Service unavailable"); setFormError(""); setEmployeeSearch(""); }}>Edit</Button><Button size="sm" variant="danger" disabled={saving} onClick={() => { setRevokeTarget(first); setRevokeError(""); }}>Cancel</Button></div>}
            </article>;
          })}
        </div>}
    </Card>
    <ConfirmModal
      open={Boolean(pendingSave)}
      title={pendingSave?.editingId ? "Confirm Paid Rest update" : "Confirm Paid Rest employees"}
      description={pendingSave && <div className="space-y-2 text-sm">
        <p>Only the employees selected below will receive Paid Rest for {eventById.get(pendingSave.serviceId)?.serviceRef ?? "this Service"} on {dateLabel(pendingSave.restDate)}.</p>
        <ul className="list-disc space-y-1 pl-5">{pendingSave.employeeIds.map(id => <li key={id}>{employeeById.get(id)?.fullName ?? "Employee unavailable"}</li>)}</ul>
        <p>Unselected Service employees retain their normal attendance classification.</p>
      </div>}
      confirmLabel={pendingSave?.editingId ? "Confirm Update" : "Confirm Paid Rest"}
      loading={saving}
      onConfirm={() => void save()}
      onCancel={() => { if (!saving) setPendingSave(null); }}
    />
    <ConfirmModal open={Boolean(revokeTarget)} title="Cancel Paid Rest?" description={<div><p>This cancels morning Paid Rest for all selected employees in this Service group. Original attendance classifications will be restored.</p>{revokeError && <div className="mt-3"><AlertMessage tone="error" message={revokeError} /></div>}</div>} confirmLabel="Cancel Paid Rest" loading={saving} onConfirm={() => void cancelGroup()} onCancel={() => { if (!saving) setRevokeTarget(null); }} />
  </div>;
}
