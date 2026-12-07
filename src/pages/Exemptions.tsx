import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ShieldCheck,
  Plus,
  CalendarDays,
  Trash2,
  RotateCcw,
  X,
  Upload,
} from "lucide-react";
import { type Exemption, type LateRecord } from "../context/AttendanceContext";
import { useAttendance } from "../context/useAttendance";
import { useEmployees } from "../context/useEmployees";
import { EmployeeAvatar } from "../components/employees/EmployeeAvatar";
import { EmployeeFilterCombobox } from "../components/employees/EmployeeFilterCombobox";
import { useAuth } from "../context/useAuth";
import { AdminOfficeFilter } from "../components/ui/AdminOfficeFilter";
import { activeAdminOffices } from "../components/ui/activeAdminOffices";
import { createDateExemptionRule, disableDateExemptionRule, listDateExemptionRules, loadCrossWorkspaceExemptionWorkflowData, submitLinkedExemption, uploadExemptionPicture, validateExemptionPicture, loadExemptionPictures, deleteExemptionPicture, updateExemptionEvidence, type DateExemptionRule } from "../services/attendanceService";
import type { ExemptionPicture } from "../context/AttendanceContext";
import { ExemptionPictureGallery } from "../components/exemptions/ExemptionPictureGallery";
import { describeSubmitExemptionError, filterExemptionHistory, formatOptionalReportedTime, matchingLinkedLateRecords } from "../utils/exemptionForms";
import { informedPeopleForScope } from "../utils/informedPeople";
import { operationError } from "../utils/operationFeedback";
import { formatTime12Hour } from "../utils/attendanceForms";
import { ServiceModal } from "../components/ServiceModal";
import { InformedPersonChips } from "../components/attendance/InformedPersonChips";
import {
  PageHeader,
  Card,
  Button,
  Input,
  Select,
  SearchableCombobox,
  Textarea,
  Badge,
  EmptyState,
  AlertMessage,
  ConfirmModal,
  SectionHeader,
  SkeletonTable,
  toast,
} from "../components/ui";

function getSafeDate(dateValue: string) {
  const parsed = new Date(dateValue);
  return Number.isNaN(parsed.getTime())
    ? new Date(`${dateValue}T00:00:00`)
    : parsed;
}

type RestoreTarget = { id: string; name: string; date: string } | null;
type DeleteTarget = { id: string; name: string; date: string } | null;

function SelectedPicturePreview({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [previewUrl] = useState(() => URL.createObjectURL(file));
  useEffect(() => {
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-white p-2">
      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-md bg-slate-100">
        {previewUrl && <img src={previewUrl} alt="" className="h-full w-full object-cover" />}
      </div>
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-700" title={file.name}>{file.name}</span>
      <button type="button" onClick={onRemove} aria-label={`Remove ${file.name}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function PictureUploadField({
  files,
  disabled,
  onSelect,
  onRemove,
  error,
  label = "Add pictures",
}: {
  files: File[];
  disabled: boolean;
  onSelect: (files: File[]) => void;
  onRemove: (index: number) => void;
  error?: string;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const takeFiles = (list: FileList | File[]) => {
    const selected = Array.from(list);
    if (selected.length) onSelect(selected);
  };
  return (
    <div>
      <p className="mb-1 text-sm font-medium text-slate-700">{label}</p>
      <p className="mb-2 text-xs text-slate-500">Upload up to 3 pictures, max 5 MB each.</p>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => { takeFiles(event.currentTarget.files ?? []); event.currentTarget.value = ""; }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        onDragEnter={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }}
        onDragOver={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }}
        onDragLeave={(event) => { event.preventDefault(); if (event.currentTarget === event.target) setDragging(false); }}
        onDrop={(event) => { event.preventDefault(); setDragging(false); if (!disabled) takeFiles(event.dataTransfer.files); }}
        className={`flex min-h-32 w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-5 text-center transition ${disabled ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60" : dragging ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-slate-50/70 hover:border-brand-400 hover:bg-brand-50/50"}`}
        aria-label={`${label}. Browse or drop pictures here. JPG, JPEG, and PNG, up to 5 MB each.`}
      >
        <span className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-white text-brand-700 shadow-sm"><Upload className="h-5 w-5" /></span>
        <span className="text-sm font-semibold text-slate-800">Drop pictures here or <span className="text-brand-700 underline underline-offset-2">Browse</span></span>
        <span className="mt-1 text-xs text-slate-500">JPG, JPEG, PNG · Max 5 MB each</span>
        {disabled && <span className="mt-1 text-xs text-slate-500">Maximum of 3 pictures selected</span>}
      </button>
      {error && <p className="mt-2 text-sm font-medium text-rose-700" role="alert">{error}</p>}
      {files.length > 0 && <div className="mt-3 grid gap-2 sm:grid-cols-2">{files.map((file, index) => <SelectedPicturePreview key={`${file.name}-${file.lastModified}-${index}`} file={file} onRemove={() => onRemove(index)} />)}</div>}
    </div>
  );
}

function addValidatedPictures(files: File[], currentCount: number): File[] {
  if (files.length + currentCount > 3) throw new Error("You can upload up to 3 pictures.");
  files.forEach(validateExemptionPicture);
  return files;
}

export function Exemptions() {
  const { workspace, hrScope, role, adminWorkspaces, adminOffice } = useAuth();
  const readOnly = role === "Admin";
  const {
    loading,
    exemptions,
    refreshAttendanceData,
    restoreExemptionLate,
    deleteExemption,
  } = useAttendance();
  const { activeEmployees } = useEmployees();

  const [formData, setFormData] = useState({ employeeId: "", employeeName: "", reason: "", date: "", informed: [] as string[] });
  const [pictureFiles, setPictureFiles] = useState<File[]>([]);
  const [pictureError, setPictureError] = useState("");
  const [pictureMap, setPictureMap] = useState<Map<string, ExemptionPicture[]>>(new Map());
  const [editTarget, setEditTarget] = useState<Exemption | null>(null);
  const [editReason, setEditReason] = useState("");
  const [editPictures, setEditPictures] = useState<ExemptionPicture[]>([]);
  const [editFiles, setEditFiles] = useState<File[]>([]);
  const [lateRecordId, setLateRecordId] = useState("");
  const [workflowData, setWorkflowData] = useState<{ lateRecords: LateRecord[]; exemptions: Exemption[] }>({ lateRecords: [], exemptions: [] });
  const employeeOptions = useMemo(() => [...activeEmployees].sort((a, b) => a.fullName.localeCompare(b.fullName)), [activeEmployees]);
  const officeEmployeeOptions = useMemo(() => employeeOptions.filter((employee) => adminOffice === "all" || employee.workspace === adminOffice), [employeeOptions, adminOffice]);
  const informedOptions = informedPeopleForScope(hrScope);
  const selectedEmployee = useMemo(() => activeEmployees.find((employee) => employee.id === formData.employeeId), [activeEmployees, formData.employeeId]);
  const matchingLates = useMemo(() => matchingLinkedLateRecords(workflowData.lateRecords, workflowData.exemptions, selectedEmployee?.fullName ?? "", formData.date, selectedEmployee?.id), [workflowData, formData.date, selectedEmployee?.fullName, selectedEmployee?.id]);
  const selectedLate = matchingLates.find((item) => item.id === lateRecordId);
  const lateLabelCounts = useMemo(() => matchingLates.reduce((counts, late) => {
    const key = `${late.timeIn}|${late.minutesLate}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  }, new Map<string, number>()), [matchingLates]);
  const refreshWorkflowData = useCallback(async () => { if (workspace) setWorkflowData(await loadCrossWorkspaceExemptionWorkflowData(workspace)); }, [workspace]);
  const handleNewPictureSelection = (files: File[]) => {
    try { const validFiles = addValidatedPictures(files, pictureFiles.length); setPictureFiles((current) => [...current, ...validFiles]); setPictureError(""); }
    catch (error) { setPictureError(error instanceof Error ? error.message : "Could not add these pictures."); }
  };
  const handleEditPictureSelection = (files: File[]) => {
    try { const validFiles = addValidatedPictures(files, editPictures.length + editFiles.length); setEditFiles((current) => [...current, ...validFiles]); setPictureError(""); }
    catch (error) { setPictureError(error instanceof Error ? error.message : "Could not add these pictures."); }
  };
  useEffect(() => {
    const load = async () => { await refreshWorkflowData(); };
    void load();
  }, [refreshWorkflowData]);
  useEffect(() => { if (workspace) void Promise.all(activeAdminOffices(role === "Admin" ? adminWorkspaces : [workspace], role === "Admin" ? adminOffice : workspace).map(loadExemptionPictures)).then((maps) => setPictureMap(new Map(maps.flatMap((map) => [...map])))).catch(() => setPictureMap(new Map())); }, [workspace, role, adminWorkspaces, adminOffice, exemptions.length]);
  useEffect(() => { if (workspace) void listDateExemptionRules(workspace).then(setDateRules).catch(() => setDateRules([])); }, [workspace]);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<RestoreTarget>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>(null);
  const [historySearch, setHistorySearch] = useState("");
  const [historyEmployeeId, setHistoryEmployeeId] = useState("");
  useEffect(() => {
    if (role === "Admin" && historyEmployeeId && !officeEmployeeOptions.some((employee) => employee.id === historyEmployeeId)) {
      setHistoryEmployeeId("");
    }
  }, [role, historyEmployeeId, officeEmployeeOptions]);
  const [historyYear, setHistoryYear] = useState("all");
  const [historyMonth, setHistoryMonth] = useState("all");
  const [resultsStatus, setResultsStatus] = useState<"all" | "approved" | "declined" | "pending" | null>(null);
  const [dateRule, setDateRule] = useState({ date: "", startTime: "", endTime: "", reason: "" });
  const [dateRules, setDateRules] = useState<DateExemptionRule[]>([]);
  const [dateRuleModalOpen, setDateRuleModalOpen] = useState(false);
  const [dateRuleSaving, setDateRuleSaving] = useState(false);
  const [dateRuleError, setDateRuleError] = useState("");
  const closeDateRuleModal = () => {
    if (dateRuleSaving) return;
    setDateRuleModalOpen(false);
    setDateRule({ date: "", startTime: "", endTime: "", reason: "" });
    setDateRuleError("");
  };

  const historyYears = useMemo(() => [...new Set(exemptions.map((record) => String(getSafeDate(record.date).getFullYear())))].sort((a, b) => b.localeCompare(a)), [exemptions]);

  const filteredExemptions = useMemo(() => filterExemptionHistory(exemptions, {
    search: hrScope === "ITC" || role === "Admin" ? "" : historySearch,
    employeeId: hrScope === "ITC" || role === "Admin" ? historyEmployeeId : undefined,
    year: historyYear,
    month: historyMonth,
    status: "all",
    sort: "newest",
  }), [exemptions, hrScope, role, historyEmployeeId, historySearch, historyYear, historyMonth]);
  const exemptionSummary = useMemo(() => ({
    total: filteredExemptions.length,
    approved: filteredExemptions.filter((record) => record.approvalStatus === "approved").length,
    declined: filteredExemptions.filter((record) => record.approvalStatus === "declined").length,
    pending: filteredExemptions.filter((record) => !record.approvalStatus || record.approvalStatus === "pending").length,
  }), [filteredExemptions]);
  const resultExemptions = resultsStatus === "all" ? filteredExemptions : filteredExemptions.filter((record) => resultsStatus === "pending" ? !record.approvalStatus || record.approvalStatus === "pending" : record.approvalStatus === resultsStatus);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!formData.employeeId || !formData.reason || !formData.date) {
      setFeedback({
        type: "error",
        message: "Please complete employee name, date, and reason.",
      });
      return;
    }

    if (!selectedEmployee || !selectedLate || !Number.isSafeInteger(Number(selectedLate.id))) {
      setFeedback({ type: "error", message: "Choose an eligible late record before submitting." });
      return;
    }
    try {
      const exemptionId = await submitLinkedExemption({ employeeId: selectedEmployee.id, lateRecordId: Number(selectedLate.id), reason: formData.reason, informedParties: formData.informed });
      for (const file of pictureFiles) await uploadExemptionPicture(workspace as "APP" | "WAIS", String(exemptionId), file);
      await refreshAttendanceData();
      await refreshWorkflowData();
      setFeedback({ type: "success", message: "Exemption submitted as Pending. The linked late remains counted until approval." });
      setFormData({ employeeId: "", employeeName: "", reason: "", date: "", informed: [] });
      setPictureFiles([]);
      setLateRecordId("");
    } catch (error) {
      setFeedback({ type: "error", message: describeSubmitExemptionError(error) });
    }
  };

  const handleRestoreConfirm = async () => {
    if (!restoreTarget) return;
    try {
      await restoreExemptionLate(restoreTarget.id);
      await refreshWorkflowData();
      setFeedback({ type: "success", message: `${restoreTarget.name}'s exact linked late is counted in Late Records again. The approved exemption remains in history.` });
      setRestoreTarget(null);
    } catch { setFeedback({ type: "error", message: "Could not restore the linked late record." }); }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    const result = await deleteExemption(deleteTarget.id);
    if (!result.success) { toast.error("Delete failed", result.message); return; }
    setDeleteTarget(null);
    toast.success("Record moved to Trash.");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Late Exemptions"
        description={readOnly ? "Review scoped exemption records and their approval status." : "Submit a linked late exemption for Admin review. Pending requests leave the late counted."}
        actions={readOnly ? <AdminOfficeFilter /> : undefined}
        className={readOnly ? "mx-auto w-full max-w-6xl" : ""}
      />

      {!readOnly && <Card className="mx-auto w-full max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <SectionHeader icon={<CalendarDays className="w-5 h-5" />} iconTone="brand" title="Date-based Exemption Rules" description="Create temporary Late exemption windows for exceptional conditions." />
          <Button size="sm" leftIcon={<Plus className="h-3.5 w-3.5" />} onClick={() => { setDateRuleError(""); setDateRuleModalOpen(true); }}>New Exemption Rule</Button>
        </div>
        <div className="mt-5 space-y-2">
          {dateRules.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 px-3 py-3 text-center text-sm text-slate-500">No date-based exemption rules.</p>}
          {dateRules.map((rule) => <div key={rule.id} className="grid gap-3 rounded-lg border border-slate-200 px-4 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto] sm:items-center">
            <div className="min-w-0">
              <strong className="block text-slate-800">{new Date(`${rule.exemptionDate}T00:00:00`).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</strong>
              <span className="text-slate-500">{rule.startTime && rule.endTime ? `${formatTime12Hour(rule.startTime)} – ${formatTime12Hour(rule.endTime)}` : "Legacy date-only rule · No automatic matches"}</span>
            </div>
            <div className="min-w-0 break-words"><span className="font-medium text-slate-800">{rule.reason}</span></div>
            <div className="flex items-center gap-2 sm:justify-end">
              <Badge tone={rule.isActive && rule.startTime && rule.endTime ? "success" : "neutral"}>{rule.isActive ? rule.startTime && rule.endTime ? "Active" : "Needs time window" : "Disabled"}</Badge>
              {rule.isActive && <Button variant="secondary" size="sm" onClick={async () => { try { await disableDateExemptionRule(rule.id); if (workspace) setDateRules(await listDateExemptionRules(workspace)); } catch (error) { setFeedback({ type: "error", message: operationError(error, "disable this Exemption rule") }); } }}>Disable</Button>}
            </div>
          </div>)}
        </div>
      </Card>}

      {!readOnly && dateRuleModalOpen && <ServiceModal compact title="New Date-based Exemption Rule" onClose={closeDateRuleModal}>
        <div className="space-y-4">
          {dateRuleError && <AlertMessage tone="error" message={dateRuleError} />}
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Date" type="date" required value={dateRule.date} onChange={(e) => setDateRule({ ...dateRule, date: e.target.value })} />
            <Input label="Start Time" type="time" required value={dateRule.startTime} onChange={(e) => setDateRule({ ...dateRule, startTime: e.target.value })} />
            <Input label="End Time" type="time" required value={dateRule.endTime} onChange={(e) => setDateRule({ ...dateRule, endTime: e.target.value })} />
          </div>
          <Input label="Reason" required value={dateRule.reason} onChange={(e) => setDateRule({ ...dateRule, reason: e.target.value })} />
          {dateRule.startTime && dateRule.endTime && dateRule.endTime <= dateRule.startTime && <p className="text-sm text-danger-700">End Time must be later than Start Time.</p>}
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <Button variant="secondary" disabled={dateRuleSaving} onClick={closeDateRuleModal}>Cancel</Button>
            <Button disabled={!dateRule.date || !dateRule.startTime || !dateRule.endTime || dateRule.endTime <= dateRule.startTime || !dateRule.reason.trim()} loading={dateRuleSaving} onClick={async () => {
              setDateRuleSaving(true);
              setDateRuleError("");
              try {
                await createDateExemptionRule(dateRule);
                setDateRuleModalOpen(false);
                setDateRule({ date: "", startTime: "", endTime: "", reason: "" });
                setFeedback({ type: "success", message: "Date exemption rule created. Matching Lates are Pending Admin review." });
                try {
                  if (workspace) setDateRules(await listDateExemptionRules(workspace));
                  await refreshWorkflowData();
                } catch {
                  setFeedback({ type: "error", message: "Rule created, but the page could not refresh. Reload to see the updated list." });
                }
              } catch (error) {
                setDateRuleError(operationError(error, "create this date-based Exemption rule"));
              } finally {
                setDateRuleSaving(false);
              }
            }}>Create Rule</Button>
          </div>
        </div>
      </ServiceModal>}

      <div className={`mx-auto grid w-full max-w-6xl grid-cols-1 gap-6 ${readOnly ? "lg:grid-cols-1" : "lg:grid-cols-3"}`}>
        {!readOnly && <div className="lg:col-span-1">
          <Card className="lg:sticky lg:top-24">
            <SectionHeader
              icon={<ShieldCheck className="w-5 h-5" />}
              iconTone="brand"
              title="Add Exemption"
              description="Choose an active employee, supply the attendance details, then submit for review."
            />

            {feedback && (
              <div className="mt-4">
                <AlertMessage
                  tone={feedback.type}
                  message={feedback.message}
                  onDismiss={() => setFeedback(null)}
                />
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 mt-5">
              <SearchableCombobox label="Employee Name" required value={formData.employeeName} placeholder="Search active employees" options={employeeOptions.map((employee) => ({ id: employee.id, label: employee.fullName }))} onClear={() => { if (formData.employeeId) setFormData({ ...formData, employeeId: "", employeeName: "" }); setLateRecordId(""); }} onSelect={(employee) => { setFormData({ ...formData, employeeId: employee.id, employeeName: employee.label }); setLateRecordId(""); }} />

              <Input
                label="Date"
                type="date"
                required
                value={formData.date}
                onChange={(e) => { setFormData({ ...formData, date: e.target.value }); setLateRecordId(""); }}
              />

              <Select label="Matching Late Record" required value={lateRecordId} disabled={!formData.employeeId || !formData.date || matchingLates.length === 0} onChange={(event) => setLateRecordId(event.target.value)} hint="Choose the exact late arrival to exempt."><option value="">{matchingLates.length === 0 ? "No eligible late record" : "Select matching late"}</option>{matchingLates.map((late) => { const key = `${late.timeIn}|${late.minutesLate}`; return <option key={late.id} value={late.id}>{late.timeIn ?? "Recorded late"} — {late.minutesLate ?? 0} minutes late{(lateLabelCounts.get(key) ?? 0) > 1 ? ` • Record ${late.id}` : ""}</option>; })}</Select>
              {formData.employeeName && formData.date && matchingLates.length === 0 && <p className="-mt-2 text-xs text-slate-500">No active, unlinked uploaded late record matches this employee and date.</p>}

              <fieldset>
              <div className="space-y-2"><SearchableCombobox label="Add informed person" placeholder="Search or add a name" options={informedOptions.filter((person) => !formData.informed.includes(person)).map((person) => ({ id: person, label: person }))} onSelect={(person) => setFormData({ ...formData, informed: [...formData.informed, person.label] })} onCreateCustom={(person) => setFormData({ ...formData, informed: [...formData.informed, person] })} /><InformedPersonChips people={formData.informed} onRemove={(person) => setFormData({ ...formData, informed: formData.informed.filter((value) => value !== person) })} /></div>
              </fieldset>

              <Textarea
                label="Reason"
                required
                rows={3}
                placeholder="Official reason for exemption..."
                value={formData.reason}
                onChange={(e) =>
                  setFormData({ ...formData, reason: e.target.value })
                }
              />

              <PictureUploadField files={pictureFiles} disabled={pictureFiles.length >= 3} onSelect={handleNewPictureSelection} onRemove={(index) => setPictureFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))} error={pictureError} label="Picture" />

              <Button
                type="submit"
                variant="primary"
                disabled={!lateRecordId || !formData.reason.trim()}
                fullWidth
                leftIcon={<Plus className="w-4 h-4" />}
              >
                Submit for Approval
              </Button>
            </form>
          </Card>
        </div>}

        <div className={`${readOnly ? "lg:col-span-1" : "lg:col-span-2"} space-y-4`}>
          <>
            <Card>
              <SectionHeader icon={<CalendarDays className="w-5 h-5" />} iconTone="neutral" title="Search & Filters" description="Review exemption history by employee and date. Newest records appear first." />
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1.5fr)_repeat(2,minmax(140px,1fr))] lg:items-start">
                {hrScope === "ITC" || role === "Admin" ? <EmployeeFilterCombobox employees={role === "Admin" ? officeEmployeeOptions : activeEmployees} selectedEmployeeId={historyEmployeeId} onChange={setHistoryEmployeeId} /> : <Input label="Search Employee" type="search" placeholder="Search employee" value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} />}
                  <Select label="Year" value={historyYear} onChange={(event) => setHistoryYear(event.target.value)}><option value="all">All Years</option>{historyYears.map((item) => <option key={item}>{item}</option>)}</Select>
                  <Select label="Month" value={historyMonth} onChange={(event) => setHistoryMonth(event.target.value)}><option value="all">All Months</option>{Array.from({ length: 12 }, (_, index) => { const value = String(index + 1).padStart(2, "0"); return <option key={value} value={value}>{new Date(2000, index, 1).toLocaleDateString("en-US", { month: "long" })}</option>; })}</Select>
              </div>
            </Card>
            <Card>
              <SectionHeader title="Exemption Summary" description={historySearch.trim() ? `Counts for employees matching “${historySearch.trim()}”.` : "Counts for the currently filtered record set."} />
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{([["Total Requests", exemptionSummary.total, "all"], ["Approved", exemptionSummary.approved, "approved"], ["Declined", exemptionSummary.declined, "declined"], ["Pending", exemptionSummary.pending, "pending"]] as const).map(([label, value, status]) => <button type="button" key={label} onClick={() => setResultsStatus(status)} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-left transition hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:hover:bg-surface-muted"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-xl font-semibold text-slate-900">{value}</p></button>)}</div>
            </Card>
          {resultsStatus && <ServiceModal compact compactContent title={`${resultsStatus === "all" ? "All" : resultsStatus === "pending" ? "Pending" : resultsStatus === "approved" ? "Approved" : "Declined"} Exemptions`} subtitle={`${resultExemptions.length} matching record${resultExemptions.length === 1 ? "" : "s"}`} onClose={() => setResultsStatus(null)} suspendEscape={Boolean(deleteTarget || restoreTarget || editTarget)}>

          {loading ? (
            <Card padded={false}>
              <SkeletonTable rows={4} columns={4} />
            </Card>
          ) : resultExemptions.length === 0 ? (
            <Card>
              <EmptyState
                icon={<ShieldCheck className="w-6 h-6" />}
                title={
                  "No exemptions found"
                }
                description={
                  "Use the form on the left to submit an exemption for approval."
                }
                bordered={false}
              />
            </Card>
          ) : (
            <>
              <p className="text-sm text-slate-500 px-1">
                Showing{" "}
                <span className="font-semibold text-slate-900">
                  {resultExemptions.length}
                </span>{" "}
                record(s)
              </p>

              <ul className="space-y-2">
                {resultExemptions.map((record) => {
                  const recordDate = getSafeDate(record.date);
                  const reportedTime = formatOptionalReportedTime(record.time);
                  const informedPeople = Array.isArray(record.informed)
                    ? record.informed.filter((person) => typeof person === "string" && person.trim())
                    : [];

                  return (
                    <li
                      key={record.id}
                      className="rounded-lg border border-slate-200 bg-white p-4 hover:border-slate-300 transition-colors relative overflow-hidden"
                    >
                      <div className="absolute left-0 top-0 bottom-0 w-1 bg-brand-500" />
                      <div className="flex items-start gap-4 pl-2">
                        <EmployeeAvatar name={record.name} />

                        <div className="flex-1 min-w-0">
                          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                            <div className="min-w-0">
                              <h3 className="text-sm font-semibold text-slate-900 truncate">
                                {record.name}
                              </h3>
                              {readOnly && adminWorkspaces.length > 1 && record.workspace && <p className="text-xs text-slate-500">{record.workspace === "WAIS" ? "Main Office" : "ITC Plant"}</p>}
                              <p className="text-xs text-slate-500 mt-0.5">
                                {recordDate.toLocaleDateString("en-US")}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                              <Badge tone={record.approvalStatus === "approved" ? "success" : record.approvalStatus === "declined" ? "danger" : "warning"}>{record.approvalStatus === "approved" ? "Approved" : record.approvalStatus === "declined" ? "Declined" : "Pending"}</Badge>
                              {!readOnly && record.approvalStatus === "approved" && !record.lateRestoredAt && <Button
                                variant="warning"
                                size="sm"
                                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                                onClick={() =>
                                  setRestoreTarget({
                                    id: record.id,
                                    name: record.name,
                                    date: record.date,
                                  })
                                }
                              >
                                Restore Late Record
                              </Button>}
                              {!readOnly && <Button
                                variant="danger"
                                size="sm"
                                leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                                onClick={() =>
                                  setDeleteTarget({
                                    id: record.id,
                                    name: record.name,
                                    date: record.date,
                                  })
                                }
                              >
                                Delete
                              </Button>}
                            </div>
                          </div>
                          <ExemptionPictureGallery pictures={pictureMap.get(record.id) ?? []} employeeName={record.name} />

                          <div className="mt-3 rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 text-sm text-slate-700 leading-5">
                            <span className="font-medium text-slate-900">
                              Reason:
                            </span>{" "}
                            {record.reason}
                          </div>
                          <p className="mt-2 text-xs text-slate-500">Linked late: {record.lateTime || "Not recorded"} • {record.minutesLate ?? 0} minute(s)</p>
                          {(reportedTime || informedPeople.length > 0) && <p className="mt-2 text-xs text-slate-500">{reportedTime ? `Time: ${reportedTime}` : ""}{reportedTime && informedPeople.length > 0 ? " • " : ""}{informedPeople.length > 0 ? `Informed: ${informedPeople.join(", ")}` : ""}</p>}
                          {record.reviewedAt && <p className="mt-2 text-xs text-slate-500">Reviewer: {record.reviewedBy ? "Admin" : "Not recorded"} • Reviewed: {new Date(record.reviewedAt).toLocaleString()} • Remarks: {record.reviewRemarks || "None"}</p>}
                          {record.lateRestoredAt && <p className="mt-2 text-xs font-medium text-warning-700">Late Record Restored • {new Date(record.lateRestoredAt).toLocaleString()}</p>}
                          {!readOnly && <Button size="sm" variant="secondary" className="mt-3" onClick={() => { setEditTarget(record); setEditReason(record.reason); setEditPictures(pictureMap.get(record.id) ?? []); setEditFiles([]); setPictureError(""); }}>Edit</Button>}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          </ServiceModal>}
          </>
        </div>
      </div>

      <ConfirmModal
        open={!!restoreTarget}
        tone="warning"
        title="Restore this late record?"
        description={
          restoreTarget ? (
            <>
              <span className="font-semibold">{restoreTarget.name}</span> on{" "}
              {new Date(restoreTarget.date).toLocaleDateString("en-US")} will be
              counted in Late Records again. The approved exemption remains in Approval History.
            </>
          ) : null
        }
        confirmLabel="Restore Late"
        onConfirm={() => void handleRestoreConfirm()}
        onCancel={() => setRestoreTarget(null)}
      />

      <ConfirmModal
        open={!!deleteTarget}
        tone="danger"
        title="Move this record to Trash?"
        description="This will only remove this selected HR record. It will not affect uploaded files, Late Records, or other HR records."
        confirmLabel="Move to Trash"
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />
      {editTarget && <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-sm sm:p-5"><Card className="max-h-[92vh] w-full max-w-2xl overflow-y-auto p-4 sm:p-6"><SectionHeader title="Edit Exemption" description="Update the reason and manage evidence pictures." /><Textarea className="mt-4" label="Reason" required rows={3} value={editReason} onChange={(event) => setEditReason(event.target.value)} />
        <div className="mt-5"><ExemptionPictureGallery pictures={editPictures} employeeName={editTarget.name} title="Existing pictures" onRemove={(picture) => setEditPictures((current) => current.filter((item) => item.id !== picture.id))} /></div>
        <div className="mt-5"><PictureUploadField files={editFiles} disabled={editPictures.length + editFiles.length >= 3} onSelect={handleEditPictureSelection} onRemove={(index) => setEditFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))} error={pictureError} label="Add pictures" /></div>
        <div className="mt-6 flex justify-end gap-2"><Button variant="secondary" onClick={() => setEditTarget(null)}>Cancel</Button><Button onClick={async () => { try { await updateExemptionEvidence(editTarget.id, editReason); for (const picture of (pictureMap.get(editTarget.id) ?? []).filter((item) => !editPictures.some((current) => current.id === item.id))) await deleteExemptionPicture(picture.id, picture.storagePath); for (const file of editFiles) await uploadExemptionPicture(workspace as "APP" | "WAIS", editTarget.id, file); setEditTarget(null); await refreshAttendanceData(); if (workspace) setPictureMap(await loadExemptionPictures(workspace)); } catch (error) { setFeedback({ type: "error", message: operationError(error, "update this Exemption") }); } }}>Save</Button></div>
      </Card></div>}
    </div>
  );
}
