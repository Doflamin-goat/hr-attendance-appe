import { useMemo, useState } from "react";
import { Eye, Save } from "lucide-react";
import { useAuth } from "../../context/useAuth";
import type { Employee } from "../../services/employeeService";
import { cancelPendingLeaveRequest, removeLeaveRequest, setEmployeeRemainingLeave, setEmployeeVLEntitlement, type EmployeeLeaveAdjustment, type EmployeeVLEntitlement, type LeaveRequest } from "../../services/leaveService";
import { adjustmentPartsToMinutes, ANNUAL_LEAVE_ENTITLEMENT_MINUTES, leaveBucketTotals, formatLeaveNormalizedUnits, LEAVE_WORKDAY_MINUTES, LEAVE_NORMALIZED_UNITS_PER_MINUTE } from "../../utils/leaveRules";
import { AlertMessage, Button, Card, ConfirmModal, EmptyState, Input, SectionHeader, Select } from "../ui";
import { EmployeeAvatar } from "../employees/EmployeeAvatar";
import { EmployeeFilterCombobox } from "../employees/EmployeeFilterCombobox";
import { LeaveHistoryModal } from "./LeaveHistoryModal";
import { ServiceModal } from "../ServiceModal";
import { operationError } from "../../utils/operationFeedback";

type Props = {
  employees: Employee[];
  requests: LeaveRequest[];
  historyRequests: LeaveRequest[];
  adjustments: EmployeeLeaveAdjustment[];
  vlEntitlements: EmployeeVLEntitlement[];
  vlEntitlementsUnavailable?: boolean;
  year: string;
  onYearChange: (year: string) => void;
  canEditAdjustments?: boolean;
  onAdjustmentSaved?: () => Promise<void>;
};

type Draft = { days: string; hours: string; minutes: string };

function parts(total: number): Draft {
  return {
    days: String(Math.floor(total / LEAVE_WORKDAY_MINUTES)),
    hours: String(Math.floor((total % LEAVE_WORKDAY_MINUTES) / 60)),
    minutes: String(total % 60),
  };
}

export function LeaveRegistry({ employees, requests, historyRequests, adjustments, vlEntitlements, vlEntitlementsUnavailable = false, year, onYearChange, canEditAdjustments = false, onAdjustmentSaved }: Props) {
  // The registry previously used `grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_180px]` and label={hrScope === "ITC" ? "Year" : undefined}; the expanded row now adds Month and Exact Date filters.
  const { user, hrScope } = useAuth();
  const [search, setSearch] = useState("");
  const [filterEmployeeId, setFilterEmployeeId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState<Draft>(parts(0));
  const [busy, setBusy] = useState(false);
  const [vlEditingId, setVLEditingId] = useState("");
  const [vlDraft, setVLDraft] = useState<Draft>(parts(0));
  const [activeEditor, setActiveEditor] = useState<"sil" | "vl" | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [pendingRequest, setPendingRequest] = useState<LeaveRequest | null>(null);
  const [removalReason, setRemovalReason] = useState("");
  const yearNumber = Number(year);
  const years = useMemo(() => Array.from(new Set([String(new Date().getFullYear()), ...historyRequests.map((item) => item.leaveDate.slice(0, 4)), ...adjustments.map((item) => String(item.leaveYear))])).sort((a, b) => b.localeCompare(a)), [historyRequests, adjustments]);
  const visibleEmployees = useMemo(() => employees.filter((employee) => hrScope === "ITC" ? !filterEmployeeId || employee.id === filterEmployeeId : employee.fullName.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())), [employees, filterEmployeeId, hrScope, search]);
  const selected = employees.find((employee) => employee.id === selectedId) ?? null;
  const selectedHistory = historyRequests.filter((item) => item.employeeId === selectedId).sort((a, b) => b.leaveDate.localeCompare(a.leaveDate) || b.submittedAt.localeCompare(a.submittedAt));

  const totals = (employeeId: string) => {
    const annual = requests.filter((item) => item.employeeId === employeeId && item.leaveDate.startsWith(year));
    const adjustment = adjustments.find((item) => item.employeeId === employeeId && item.leaveYear === yearNumber)?.adjustmentMinutes ?? 0;
    const vlEntitlement = vlEntitlements.find((item) => item.employeeId === employeeId && item.leaveYear === yearNumber)?.entitlementUnits ?? null;
    return { sil: leaveBucketTotals(annual, yearNumber, "SIL", adjustment, null), vl: leaveBucketTotals(annual, yearNumber, "VL", 0, vlEntitlement), vlEntitlement };
  };

  const beginEdit = (employeeId: string) => {
    setEditingId(employeeId);
    setDraft(parts(Math.round(totals(employeeId).sil.remainingUnits / LEAVE_NORMALIZED_UNITS_PER_MINUTE)));
    setFeedback(null);
  };

  const saveVL = async () => {
    if (![vlDraft.days, vlDraft.hours, vlDraft.minutes].every((value) => /^\d+$/.test(value))
      || Number(vlDraft.hours) > 7 || Number(vlDraft.minutes) > 59) {
      setFeedback({ type: "error", message: "Enter whole VL values using 0–7 hours and 0–59 minutes." }); return;
    }
    setBusy(true); setFeedback(null);
    try {
      await setEmployeeVLEntitlement(vlEditingId, yearNumber,
        adjustmentPartsToMinutes(Number(vlDraft.days), Number(vlDraft.hours), Number(vlDraft.minutes)) * LEAVE_NORMALIZED_UNITS_PER_MINUTE);
      await onAdjustmentSaved?.();
      setFeedback({ type: "success", message: "VL entitlement updated." });
      setActiveEditor(null);
    } catch (error) { setFeedback({ type: "error", message: operationError(error, "save VL entitlement") }); }
    finally { setBusy(false); }
  };

  const save = async () => {
    const minutes = adjustmentPartsToMinutes(Number(draft.days), Number(draft.hours), Number(draft.minutes));
    if (![draft.days, draft.hours, draft.minutes].every((value) => /^\d+$/.test(value)) || Number(draft.hours) > 7 || Number(draft.minutes) > 59) {
      setFeedback({ type: "error", message: "Enter whole values using 0–7 hours and 0–59 minutes." }); return;
    }
    if (minutes > ANNUAL_LEAVE_ENTITLEMENT_MINUTES) {
      setFeedback({ type: "error", message: "SIL balance cannot exceed the 5-day entitlement." }); return;
    }
    setBusy(true); setFeedback(null);
    try {
      await setEmployeeRemainingLeave({ employeeId: editingId, leaveYear: yearNumber, remainingMinutes: minutes, remarks: "" });
      await onAdjustmentSaved?.();
      setFeedback({ type: "success", message: "SIL balance updated successfully." });
      setActiveEditor(null);
    } catch (error) { setFeedback({ type: "error", message: operationError(error, "save SIL balance") }); }
    finally { setBusy(false); }
  };

  const changeRequest = (item: LeaveRequest) => { setFeedback(null); setRemovalReason(""); setPendingRequest(item); };
  const confirmRequestChange = async () => {
    const item = pendingRequest;
    if (!item) return;
    setBusy(true);
    try {
    if (item.status === "pending") {
      await cancelPendingLeaveRequest(item.id); await onAdjustmentSaved?.(); window.dispatchEvent(new Event("attendance-notifications-changed")); setFeedback({ type: "success", message: "Pending leave request cancelled." });
    }
    if (item.status === "approved" || item.status === "rejected") {
      const approved = item.status === "approved";
      if (!removalReason.trim()) return;
      await removeLeaveRequest(item.id, removalReason.trim()); await onAdjustmentSaved?.(); window.dispatchEvent(new Event("attendance-notifications-changed")); setFeedback({ type: "success", message: approved ? "Approved leave removed and balance recalculated." : "Rejected leave removed from active history." });
    }
    setPendingRequest(null);
    } catch (error) { setFeedback({ type: "error", message: operationError(error, "change this Leave request") }); }
    finally { setBusy(false); }
  };

  return <div className="min-w-0 space-y-5">
    <Card>
      <SectionHeader title="Leave Registry" description="SIL and VL balances for active employees." actions={canEditAdjustments && <>
        <Button size="sm" variant="secondary" onClick={() => { setFeedback(null); setActiveEditor("sil"); }}>Edit SIL</Button>
        <Button size="sm" variant="secondary" onClick={() => { setFeedback(null); setActiveEditor("vl"); }}>Edit VL</Button>
      </>} />
      {feedback && <div className="mt-4"><AlertMessage tone={feedback.type} message={feedback.message} onDismiss={() => setFeedback(null)} /></div>}
      <div className="mt-5 grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-2">{hrScope === "ITC" ? <EmployeeFilterCombobox employees={employees} selectedEmployeeId={filterEmployeeId} onChange={setFilterEmployeeId} /> : <Input type="search" placeholder="Search employee" value={search} onChange={(event) => setSearch(event.target.value)} />}<Select label="Year" aria-label="Leave year" value={year} onChange={(event) => { onYearChange(event.target.value); setSelectedId(null); setEditingId(""); }}>{years.map((item) => <option key={item}>{item}</option>)}</Select></div>
      <div className="mt-5 min-w-0 overflow-x-auto">
        <table className="w-full min-w-[540px] table-auto text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-3 py-3">Employee</th><th className="px-3 py-3">SIL Leave</th><th className="px-3 py-3">VL Leave</th><th className="px-3 py-3">Action</th></tr>
          </thead>
          <tbody>{visibleEmployees.map((employee) => {
            const value = totals(employee.id);
            return <tr key={employee.id} className="border-b border-slate-100">
              <td className="px-3 py-4 font-medium text-slate-900"><div className="flex min-w-0 items-start gap-2">
                <EmployeeAvatar employeeId={employee.id} name={employee.fullName} profilePhotoPath={employee.profilePhotoPath} size="sm" />
                <span className="min-w-0 break-words">{employee.fullName}<span className="block text-xs font-normal text-slate-500">{employee.employer}</span></span>
              </div></td>
              <td className="px-3 py-4 font-semibold text-slate-900">{formatLeaveNormalizedUnits(value.sil.remainingUnits)}</td>
              <td className="px-3 py-4 font-semibold text-slate-900">{vlEntitlementsUnavailable ? <span className="font-normal text-danger-700">Unavailable</span> : value.vl.entitled ? formatLeaveNormalizedUnits(value.vl.remainingUnits) : <span className="font-normal text-slate-500">Not entitled</span>}</td>
              <td className="px-3 py-4"><Button size="sm" variant="secondary" leftIcon={<Eye className="h-3.5 w-3.5" />} onClick={() => setSelectedId(employee.id)}>View History</Button></td>
            </tr>;
          })}</tbody>
        </table>
        {visibleEmployees.length === 0 && <EmptyState title="No active employees found" description="Adjust the search or add an active employee in Employee Master." bordered={false} />}
      </div>
    </Card>
    {canEditAdjustments && activeEditor === "sil" && <ServiceModal compact compactContent title="Edit SIL Leave" onClose={() => setActiveEditor(null)}>
      <div className="space-y-4">
        <p className="text-xs text-slate-500">Set the employee's SIL remaining balance for the selected calendar year. Future approved SIL deducts normally.</p>
        {feedback && <AlertMessage tone={feedback.type} message={feedback.message} onDismiss={() => setFeedback(null)} />}
        <EmployeeFilterCombobox label="Employee Name" employees={employees} selectedEmployeeId={editingId} onChange={(id) => { if (id) beginEdit(id); else { setEditingId(""); setDraft(parts(0)); } }} />
        <div><p className="mb-2 text-sm font-medium text-slate-700">SIL Leave</p><div className="grid gap-3 sm:grid-cols-3">
          <Input label="Days" type="number" min="0" max="5" value={draft.days} disabled={!editingId} onChange={(event) => setDraft({ ...draft, days: event.target.value })} placeholder="0" />
          <Input label="Hours" type="number" min="0" max="7" value={draft.hours} disabled={!editingId} onChange={(event) => setDraft({ ...draft, hours: event.target.value })} placeholder="0" />
          <Input label="Minutes" type="number" min="0" max="59" value={draft.minutes} disabled={!editingId} onChange={(event) => setDraft({ ...draft, minutes: event.target.value })} placeholder="0" />
        </div></div>
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3"><Button variant="secondary" onClick={() => setActiveEditor(null)}>Cancel</Button><Button disabled={!editingId || busy} leftIcon={<Save className="h-4 w-4" />} onClick={() => void save()}>Save SIL Balance</Button></div>
      </div>
    </ServiceModal>}
    {canEditAdjustments && activeEditor === "vl" && <ServiceModal compact compactContent title="Edit VL Leave" onClose={() => setActiveEditor(null)}>
      <div className="space-y-4">
        <p className="text-xs text-slate-500">Set the employee's total VL entitlement. Approved and pending VL requests remain accounted for in the remaining balance. Employees without a saved entitlement remain Not entitled until configured.</p>
        {vlEntitlementsUnavailable && <p role="alert" className="text-xs text-danger-700">VL entitlement data is unavailable. Reload it before editing to avoid overwriting an unknown balance.</p>}
        {feedback && <AlertMessage tone={feedback.type} message={feedback.message} onDismiss={() => setFeedback(null)} />}
        <EmployeeFilterCombobox label="Employee Name" employees={employees} selectedEmployeeId={vlEditingId} disabled={vlEntitlementsUnavailable} onChange={(id) => {
          setVLEditingId(id);
          setVLDraft(parts(Math.round((totals(id).vlEntitlement ?? 0) / LEAVE_NORMALIZED_UNITS_PER_MINUTE)));
        }} />
        <div><p className="mb-2 text-sm font-medium text-slate-700">Total VL Entitlement</p><div className="grid gap-3 sm:grid-cols-3">
          <Input label="Days" type="number" min="0" value={vlDraft.days} disabled={!vlEditingId || vlEntitlementsUnavailable} onChange={(event) => setVLDraft({ ...vlDraft, days: event.target.value })} placeholder="0" />
          <Input label="Hours" type="number" min="0" max="7" value={vlDraft.hours} disabled={!vlEditingId || vlEntitlementsUnavailable} onChange={(event) => setVLDraft({ ...vlDraft, hours: event.target.value })} placeholder="0" />
          <Input label="Minutes" type="number" min="0" max="59" value={vlDraft.minutes} disabled={!vlEditingId || vlEntitlementsUnavailable} onChange={(event) => setVLDraft({ ...vlDraft, minutes: event.target.value })} placeholder="0" />
        </div></div>
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3"><Button variant="secondary" onClick={() => setActiveEditor(null)}>Cancel</Button><Button disabled={!vlEditingId || busy || vlEntitlementsUnavailable} leftIcon={<Save className="h-4 w-4" />} onClick={() => void saveVL()}>Save VL Entitlement</Button></div>
      </div>
    </ServiceModal>}
    {selected && <LeaveHistoryModal employeeName={selected.fullName} requests={selectedHistory} canEditAdjustments={canEditAdjustments} currentUserId={user?.id} onClose={() => setSelectedId(null)} onChangeRequest={(item) => void changeRequest(item)} />}
    <ConfirmModal open={pendingRequest?.status === "pending"} title="Cancel Pending Leave?" tone="warning"
      description={pendingRequest ? <span>Cancel the pending {pendingRequest.leaveType} Leave for {pendingRequest.leaveDate}? The request will leave the active approval queue.{feedback?.type === "error" && <span className="mt-2 block text-danger-600">{feedback.message}</span>}</span> : undefined}
      confirmLabel="Cancel Leave" loading={busy} onConfirm={() => void confirmRequestChange()} onCancel={() => setPendingRequest(null)}/>
    {pendingRequest && (pendingRequest.status === "approved" || pendingRequest.status === "rejected") && <ServiceModal compact title={`Remove ${pendingRequest.status === "approved" ? "Approved" : "Rejected"} Leave`} onClose={() => !busy && setPendingRequest(null)}>
      <div className="space-y-4"><p className="text-sm text-slate-600 dark:text-slate-300">{pendingRequest.leaveType} Leave on {pendingRequest.leaveDate}. {pendingRequest.status === "approved" ? "The derived balance will be recalculated." : "This record will leave active history."}</p>
        <Input label="Removal Reason" required value={removalReason} onChange={event => setRemovalReason(event.target.value)} />
        {feedback?.type === "error" && <AlertMessage tone="error" title="Leave not removed" message={feedback.message} />}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setPendingRequest(null)}>Keep Record</Button><Button variant="danger" disabled={!removalReason.trim() || busy} onClick={() => void confirmRequestChange()}>Remove Leave</Button></div>
      </div>
    </ServiceModal>}
  </div>;
}
