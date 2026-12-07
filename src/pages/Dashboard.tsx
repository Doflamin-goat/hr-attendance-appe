import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useAttendance } from "../context/useAttendance";
import { useEmployees } from "../context/useEmployees";
import { useAuth } from "../context/useAuth";
import { activeSuspensionCount as loadActiveSuspensionCount } from "../services/suspensionService";
import { millisecondsUntilManilaMidnight } from "../utils/newFeatureBadges";
import { normalizeEmployeeName } from "../services/employeeService";
import { filterUploadedHistory, paginateUploadedHistory, sortUploadedHistory } from "../utils/fileHistory";
import { ServiceModal } from "../components/ServiceModal";
import { DashboardProposalPanels } from "../components/dashboard/DashboardProposalPanels";
import { UnifiedAdminDashboard } from "../components/dashboard/UnifiedAdminDashboard";
import { EmployeeAvatar } from "../components/employees/EmployeeAvatar";
import DragDropUpload, {
  type DragDropUploadHandle,
} from "../components/layout/DragDropUpload";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarRange,
  CheckCircle,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FolderOpen,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
  UserPlus,
  UserSearch,
  Users,
  UserX,
  UserRoundX,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  ConfirmModal,
  DashboardCard,
  DashboardSection,
  DataTable,
  EmptyState,
  FilterToolbar,
  PageHeader,
  SkeletonDashboardCard,
  SkeletonStatGrid,
  StatCard,
  toast,
  type Column,
} from "../components/ui";

function formatMonthLabel(monthKey: string) {
  if (monthKey === "all") return "All Months";
  const [year, month] = monthKey.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function formatDayLabel(dayValue: string) {
  if (dayValue === "all") return "All Dates";
  return new Date(dayValue).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

type ConfirmState =
  | { kind: "clear-all" }
  | { kind: "delete-file"; fileId: string; fileName: string; linkedExemptionIds: string[] }
  | null;

type UploadedFileRow = {
  id: string;
  fileName: string;
  uploadedAt: string;
  uploadedDate: string;
  uploadedTime: string;
  lates: number;
  undertime: number;
  generated: number;
  status: string;
};

export function Dashboard() {
  const { role, adminWorkspaces } = useAuth();
  return role === "Admin" && adminWorkspaces.length > 1
    ? <UnifiedAdminDashboard /> : <ScopedDashboard />;
}

function ScopedDashboard() {
  const { role, hrScope, workspace } = useAuth();
  const isHr = role === "HR";
  const {
    loading: attendanceLoading,
    handleFileUpload,
    mainDailyAttendance,
    fileName,
    uploadedFiles,
    lateRecords,
    allAdjustedLateRecords,
    lateSummary,
    absences,
    allExemptions,
    memoAlerts,
    unreadMemoCount,
    deleteUploadedFile,
    clearAllAttendanceHistory,
    selectedMonthScope,
    selectedDayScope,
    setSelectedMonthScope,
    setSelectedDayScope,
    monthScopeOptions,
    dayScopeOptions,
    exportFilteredWorkbook,
  } = useAttendance();

  const { activeEmployees, activeEmployeeCount, employees, loading: employeesLoading } =
    useEmployees();

  const navigate = useNavigate();
  const uploadRef = useRef<DragDropUploadHandle | null>(null);

  const isLoading =
    attendanceLoading || (employeesLoading && employees.length === 0);

  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [trashLinkedExemptions, setTrashLinkedExemptions] = useState(false);
  const [showRepeatedLatesModal, setShowRepeatedLatesModal] = useState(false);
  const [showPendingMemoModal, setShowPendingMemoModal] = useState(false);
  const [metricView, setMetricView] = useState<"employees" | "lates" | "absences" | null>(null);
  const [activeSuspensionCount, setActiveSuspensionCount] = useState<number | null>(null);
  const [suspensionToday, setSuspensionToday] = useState(() => new Date());
  useEffect(() => { if (!isHr) return; let active = true; loadActiveSuspensionCount().then(count => { if (active) setActiveSuspensionCount(count); }).catch(() => { /* Migration may not be applied yet. */ }); return () => { active = false; }; }, [isHr, suspensionToday]);
  useEffect(() => { const timer = window.setTimeout(() => setSuspensionToday(new Date()), millisecondsUntilManilaMidnight(suspensionToday)); return () => window.clearTimeout(timer); }, [suspensionToday]);
  const [showFileHistory, setShowFileHistory] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyYear, setHistoryYear] = useState("all");
  const [historyMonth, setHistoryMonth] = useState("all");
  const [historyPage, setHistoryPage] = useState(1);
  const interactiveAdminMetrics = role === "Admin" && hrScope === "ITC";

  const mainDayRecords = useMemo(() => selectedDayScope === "all" ? [] : mainDailyAttendance.filter((record) => record.workDate === selectedDayScope), [mainDailyAttendance, selectedDayScope]);
  const mainMonthRecords = useMemo(() => selectedMonthScope === "all" ? mainDailyAttendance : mainDailyAttendance.filter((record) => record.workDate.startsWith(selectedMonthScope)), [mainDailyAttendance, selectedMonthScope]);

  const filterLabel =
    selectedDayScope !== "all"
      ? formatDayLabel(selectedDayScope)
      : selectedMonthScope !== "all"
      ? formatMonthLabel(selectedMonthScope)
      : "All Records";

  const canResetFilters =
    selectedMonthScope !== "all" || selectedDayScope !== "all";

  const monthOptions = useMemo(
    () => [
      { value: "all", label: "All Months" },
      ...monthScopeOptions.map((month) => ({
        value: month,
        label: formatMonthLabel(month),
      })),
    ],
    [monthScopeOptions]
  );

  const dayOptions = useMemo(
    () => [
      {
        value: "all",
        label:
          selectedMonthScope === "all" ? "All Dates" : "All Dates in Month",
      },
      ...dayScopeOptions.map((day) => ({
        value: day,
        label: formatDayLabel(day),
      })),
    ],
    [dayScopeOptions, selectedMonthScope]
  );

  const repeatedLateOffenders = useMemo(
    () => lateSummary.filter((entry) => entry.totalLates >= 3),
    [lateSummary]
  );

  const unregisteredEmployeeNames = useMemo(() => {
    if (lateRecords.length === 0 && absences.length === 0) return [] as string[];

    const registered = new Set(
      employees.flatMap((employee) => [
        normalizeEmployeeName(employee.fullName),
        ...(employee.attendanceName ? [normalizeEmployeeName(employee.attendanceName)] : []),
      ])
    );
    const registeredIds = new Set(employees.map((employee) => employee.id));
    const seen = new Set<string>();

    const collect = (name: string, employeeId?: string) => {
      const clean = name?.trim();
      if (!clean) return;

      const key = normalizeEmployeeName(clean);
      if (!key || (employeeId && registeredIds.has(employeeId)) || registered.has(key) || seen.has(key)) return;

      seen.add(key);
    };

    lateRecords.forEach((record) => collect(record.name, record.employeeId));
    absences.forEach((record) => collect(record.name, record.employeeId));

    return Array.from(seen);
  }, [employees, lateRecords, absences]);

  const uploadedRows = useMemo<UploadedFileRow[]>(
    () => sortUploadedHistory(uploadedFiles.map((file) => {
      const daily = mainDailyAttendance.filter((record) => record.sourceFileId === file.id);
      return { id: file.id, fileName: file.fileName, uploadedAt: file.uploadedAt,
        uploadedDate: new Date(file.uploadedAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "2-digit" }),
        uploadedTime: new Date(file.uploadedAt).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }),
        lates: file.lateRecords.length, undertime: file.generatedUndertimes.length,
        generated: daily.length + file.lateRecords.length + file.generatedUndertimes.length,
        status: daily.some((record) => !record.employeeId) ? "Needs Review" : "Imported" };
    })), [uploadedFiles, mainDailyAttendance]
  );
  const historyYears = useMemo(() => [...new Set(uploadedRows.map((file) => { const d = new Date(file.uploadedAt); return Number.isFinite(d.getTime()) ? String(d.getFullYear()) : ""; }).filter(Boolean))].sort((a,b) => b.localeCompare(a)), [uploadedRows]);
  const historyMonths = useMemo(() => [...new Set(uploadedRows.flatMap((file) => { const d = new Date(file.uploadedAt); if (!Number.isFinite(d.getTime()) || (historyYear !== "all" && String(d.getFullYear()) !== historyYear)) return []; return [String(d.getFullYear()) + "-" + String(d.getMonth()+1).padStart(2,"0")]; }))].sort((a,b) => b.localeCompare(a)), [uploadedRows, historyYear]);
  const filteredUploadedRows = useMemo(() => filterUploadedHistory(uploadedRows, historySearch, historyYear, historyMonth), [uploadedRows, historySearch, historyYear, historyMonth]);
  const historyPageCount = Math.max(1, Math.ceil(filteredUploadedRows.length / 10));
  const visibleHistoryPage = Math.min(historyPage, historyPageCount);
  const pagedUploadedRows = useMemo(() => paginateUploadedHistory(filteredUploadedRows, visibleHistoryPage, 10), [filteredUploadedRows, visibleHistoryPage]);

  const handleResetFilters = () => {
    setSelectedMonthScope("all");
    setSelectedDayScope("all");
  };

  const handleExcelExport = async () => {
    const result = await exportFilteredWorkbook();

    if (result.success) {
      toast.success("Report exported", result.message);
    } else {
      toast.error("Export failed", result.message);
    }
  };

  const handleDragDropUpload = (file: File) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);

    const input = document.createElement("input");
    input.type = "file";
    input.files = dataTransfer.files;

    handleFileUpload({
      target: input,
      currentTarget: input,
    } as React.ChangeEvent<HTMLInputElement>);
  };

  const handleConfirm = async () => {
    if (!confirmState) return;

    if (confirmState.kind === "clear-all") {
      const result = await clearAllAttendanceHistory();
      if (result.success) toast.success("History cleared", result.message);
      else toast.error("Clear incomplete", result.message);
    }

    if (confirmState.kind === "delete-file") {
      const linkedExemptionIds = trashLinkedExemptions ? confirmState.linkedExemptionIds : [];
      const result = await deleteUploadedFile(confirmState.fileId, linkedExemptionIds);
      if (result.success) {
        toast.success(result.message);
        if (result.warning) toast.warning("Refresh incomplete", result.warning);
      }
      else {
        toast.error("Delete failed", result.message);
        if (result.warning) toast.warning("Review Recycle Bin", result.warning);
      }
    }

    setConfirmState(null);
  };

  const attentionItems = useMemo(() => {
    const items: Array<{
      id: string;
      tone: "warning" | "danger" | "info";
      icon: typeof AlertTriangle;
      title: string;
      description: string;
      cta: { label: string; onClick: () => void };
    }> = [];

    if (memoAlerts.length > 0) {
      items.push({
        id: "memo",
        tone: "danger",
        icon: Bell,
        title: `${memoAlerts.length} pending memo${
          memoAlerts.length === 1 ? "" : "s"
        }`,
        description:
          unreadMemoCount > 0
            ? `${unreadMemoCount} unread. Employees crossed the 4-late threshold.`
            : "Employees crossed the 4-late threshold and need review.",
        cta: { label: "Review", onClick: () => setShowPendingMemoModal(true) },
      });
    }

    if (absences.length > 0) {
      items.push({
        id: "absences",
        tone: "danger",
        icon: UserX,
        title: `${absences.length} absence${
          absences.length === 1 ? "" : "s"
        } logged`,
        description: "Recorded absences in the current scope.",
        cta: { label: "View absences", onClick: () => setMetricView("absences") },
      });
    }

    if (unregisteredEmployeeNames.length > 0) {
      items.push({
        id: "unregistered",
        tone: "info",
        icon: UserSearch,
        title: `${unregisteredEmployeeNames.length} unregistered employee${
          unregisteredEmployeeNames.length === 1 ? "" : "s"
        }`,
        description:
          "Names found in attendance uploads are not in the employee directory yet.",
        cta: { label: "Register", onClick: () => navigate("/employees") },
      });
    }

    return items;
  }, [
    absences.length,
    memoAlerts.length,
    navigate,
    unreadMemoCount,
    unregisteredEmployeeNames.length,
  ]);

  const attentionToneClasses: Record<
    "warning" | "danger" | "info",
    { wrap: string; icon: string }
  > = {
    warning: {
      wrap: "border-warning-100 bg-warning-50/40",
      icon: "border border-warning-100 bg-warning-50 text-warning-700 dark:text-amber-300",
    },
    danger: {
      wrap: "border-danger-100 bg-danger-50/40",
      icon: "border border-danger-100 bg-danger-50 text-danger-700 dark:text-rose-300",
    },
    info: {
      wrap: "border-sky-100 bg-sky-50/40",
      icon: "border border-sky-100 bg-sky-50 text-sky-700",
    },
  };

  const quickActions = [
    {
      label: "Upload Attendance",
      description: "Import a daily biometric Excel file.",
      icon: UploadCloud,
      tone: "brand" as const,
      onClick: undefined,
    },
    {
      label: "Add Employee",
      description: "Register a new APP or WAIS employee.",
      icon: UserPlus,
      tone: "info" as const,
      onClick: () => navigate("/employees"),
    },
    {
      label: "Add Exemption",
      description: "Excuse a late arrival on record.",
      icon: ShieldCheck,
      tone: "success" as const,
      onClick: () => navigate("/exemptions"),
    },
    {
      label: "Export Report",
      description: "Generate Excel for the current scope.",
      icon: Download,
      tone: "warning" as const,
      onClick: () => {
        void handleExcelExport();
      },
    },
  ];

  const quickActionTones: Record<
    "brand" | "success" | "warning" | "info",
    string
  > = {
    brand:
      "border-brand-100 bg-brand-50 text-brand-700 group-hover:bg-brand-100",
    success:
      "border-success-100 bg-success-50 text-success-700 group-hover:bg-success-100",
    warning:
      "border-warning-100 bg-warning-50 text-warning-700 group-hover:bg-warning-100",
    info: "border-sky-100 bg-sky-50 text-sky-700 group-hover:bg-sky-100",
  };

  const uploadedColumns: Column<UploadedFileRow>[] = [
    {
      key: "fileName",
      header: "File Name",
      className: "w-[34%] align-top",
      headerClassName: "w-[34%]",
      render: (row) => isHr ? (
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md border border-brand-100 bg-brand-50 text-brand-700"><FileSpreadsheet className="h-4 w-4" /></div>
          <span className="min-w-0 break-words font-medium leading-snug text-slate-900" title={row.fileName}>{row.fileName}</span>
        </div>
      ) : <span className="text-sm text-slate-500">View only</span>,
    },
    {
      key: "uploaded", header: "Uploaded", className: "w-[22%] align-top", headerClassName: "w-[22%]",
      render: (row) => <span className="inline-flex items-baseline gap-2 whitespace-nowrap text-sm"><span className="text-slate-600">{row.uploadedDate}</span><span className="text-xs text-slate-400">{row.uploadedTime}</span></span>,
    },
    { key: "generated", header: "Generated Records", align: "center", className: "w-[14%] align-top", headerClassName: "w-[14%]", render: (row) => row.generated || "" },
    { key: "lates", header: "Lates", align: "center", className: "w-[9%] align-top", headerClassName: "w-[9%]", render: (row) => row.lates ? <span className="font-semibold text-slate-900">{row.lates}</span> : "" },
    { key: "undertime", header: "Undertime", align: "center", className: "w-[11%] align-top", headerClassName: "w-[11%]", render: (row) => row.undertime ? <span className="font-semibold text-slate-900">{row.undertime}</span> : "" },
    {
      key: "actions", header: "Actions", align: "right", className: "w-[10%] align-top whitespace-nowrap", headerClassName: "w-[10%] whitespace-nowrap",
      render: (row) => <Button variant="danger" size="sm" leftIcon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => {
        const sourceLateIds = new Set(uploadedFiles.find((file) => file.id === row.id)?.lateRecords.map((record) => record.id) ?? []);
        const linkedExemptionIds = allExemptions.filter((record) => record.lateRecordId && sourceLateIds.has(record.lateRecordId)).map((record) => record.id);
        setTrashLinkedExemptions(false);
        setConfirmState({ kind: "delete-file", fileId: row.id, fileName: row.fileName, linkedExemptionIds });
      }}>Delete</Button>,
    },
  ];

  const scopeChip = (
    <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="flex h-7 w-7 items-center justify-center rounded-md border border-brand-100 bg-brand-50 text-brand-700">
        <CalendarRange className="h-3.5 w-3.5" />
      </div>
      <div className="flex flex-col leading-tight">
        <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
          Current Scope
        </span>
        <span className="text-sm font-semibold text-slate-900">
          {filterLabel}
        </span>
      </div>
    </div>
  );

  const attentionPanel = <DashboardCard title="Needs Attention" description={`${attentionItems.length} item${attentionItems.length === 1 ? "" : "s"} need attention`} icon={attentionItems.length ? <ShieldAlert size={17}/> : <CheckCircle size={17}/>} iconTone="neutral" padded={false}>
    {attentionItems.length ? <ul className="divide-y divide-slate-100 dark:divide-border">{attentionItems.map(item => { const Icon = item.icon; return <li key={item.id} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-surface-muted"><Icon size={16} className="shrink-0 text-slate-500"/><div className="min-w-0 flex-1"><p className="text-xs font-medium text-slate-900">{item.title}</p><p className="mt-0.5 text-[11px] text-slate-500">{item.description}</p></div><Button variant="secondary" size="sm" rightIcon={<ArrowRight size={13}/>} onClick={item.cta.onClick}>{item.cta.label}</Button></li>; })}</ul> : <p className="px-4 pb-4 text-xs text-slate-500">No urgent attendance issues for the selected scope.</p>}
  </DashboardCard>;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="HR Attendance Dashboard"
          description="Loading attendance analytics and uploaded records."
          endMeta={scopeChip}
        />
        <SkeletonStatGrid count={5} />
        <SkeletonDashboardCard lines={6} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="HR Attendance Dashboard"
        description="Monitor daily attendance, late records, absences, undertime, and memo alerts across the organization."
        endMeta={scopeChip}
        actions={
          <>
            {(isHr || role === "Admin") && <Button
              variant="primary"
              leftIcon={<Download className="h-4 w-4" />}
              onClick={handleExcelExport}
            >
              Export Excel
            </Button>}
          </>
        }
      />

      <FilterToolbar
        monthValue={selectedMonthScope}
        dayValue={selectedDayScope}
        monthOptions={monthOptions}
        dayOptions={dayOptions}
        scopeLabel={filterLabel}
        onChangeMonth={(value) => {
          setSelectedMonthScope(value);
          setSelectedDayScope("all");
        }}
        onChangeDay={(value) => setSelectedDayScope(value)}
        onReset={handleResetFilters}
        canReset={canResetFilters}
      />

      {workspace === "WAIS" && hrScope === "MAIN" && selectedDayScope !== "all" && (
        <DashboardSection eyebrow="MAIN Office" title="Daily Attendance Summary" description={`${mainDayRecords.length} attendance record${mainDayRecords.length === 1 ? "" : "s"} for ${formatDayLabel(selectedDayScope)}.`}>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">{[["Present", mainDayRecords.filter((r) => r.employeeId).length], ["Missing Check-Out", mainDayRecords.filter((r) => r.status === "missing_checkout").length], ["Late", mainDayRecords.filter((r) => r.lateMinutes > 0).length], ["Half-Day", mainDayRecords.filter((r) => r.halfDay).length], ["Unmatched", mainDayRecords.filter((r) => r.status === "unmatched_employee").length], ["Complete", mainDayRecords.filter((r) => r.status === "complete").length]].map(([label, value]) => <StatCard key={String(label)} size="sm" label={String(label)} value={Number(value)} tone="brand" className="h-full" />)}</div>
          <div className="min-w-0 overflow-x-auto rounded-xl border border-slate-200 bg-white md:overflow-x-visible">
            <table className="w-full table-fixed text-sm">
              <thead className="border-b border-dashed border-slate-200 bg-transparent text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Employee</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">First In</th><th className="px-4 py-3">Last Out</th><th className="px-4 py-3">Check-Out Source</th><th className="px-4 py-3">Status</th></tr></thead>
              <tbody>{mainDayRecords.map((record) => <tr key={record.id ?? `${record.rawName}-${record.workDate}`} className="transition-colors hover:bg-brand-50/30"><td className="px-4 py-3 font-medium text-slate-900">{record.employeeName}</td><td className="px-4 py-3 text-slate-600">{new Date(`${record.workDate}T00:00:00`).toLocaleDateString("en-US")}</td><td className="px-4 py-3 text-slate-600">{record.firstIn ? new Date(`${record.workDate}T${record.firstIn}`).toLocaleTimeString("en-US") : ""}</td><td className="px-4 py-3 text-slate-600">{record.lastOut ? new Date(`${record.workDate}T${record.lastOut}`).toLocaleTimeString("en-US") : ""}</td><td className="px-4 py-3 capitalize text-slate-600">{record.checkoutSource ?? ""}</td><td className="px-4 py-3"><Badge tone={record.status === "complete" ? "success" : record.status === "missing_checkout" ? "warning" : "danger"}>{record.status.replaceAll("_", " ")}</Badge></td></tr>)}</tbody>
            </table>
          </div>
        </DashboardSection>
      )}
      {workspace === "WAIS" && hrScope === "MAIN" && selectedDayScope === "all" && selectedMonthScope !== "all" && <DashboardSection eyebrow="MAIN Office" title={`${formatMonthLabel(selectedMonthScope)} Overview`} description="Monthly totals are summarized here; use Attendance Records for full history."><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">{[["Attendance Days", new Set(mainMonthRecords.map((r) => r.workDate)).size], ["Present Records", mainMonthRecords.filter((r) => r.employeeId).length], ["Late", mainMonthRecords.filter((r) => r.lateMinutes > 0).length], ["Half-Days", mainMonthRecords.filter((r) => r.halfDay).length], ["Missing Check-Outs", mainMonthRecords.filter((r) => r.status === "missing_checkout").length], ["Unmatched", mainMonthRecords.filter((r) => r.status === "unmatched_employee").length]].map(([label, value]) => <StatCard key={String(label)} size="sm" label={String(label)} value={Number(value)} tone="brand" className="h-full" />)}</div><Button className="mt-4" onClick={() => navigate("/attendance-records")}>View Attendance Records</Button></DashboardSection>}

      {isHr && workspace === "WAIS" && hrScope === "MAIN" && <DashboardSection
        eyebrow="Shortcuts"
        title="Quick Actions"
        description="Jump straight to the most common HR tasks."
      >
        <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${isHr ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
          {quickActions.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.label}
                type="button"
                onClick={action.label === "Upload Attendance" ? () => uploadRef.current?.open() : action.onClick}
                className="group relative flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-[0_8px_20px_rgba(15,23,42,0.08)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1"
              >
                <div
                  className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg border transition-colors ${quickActionTones[action.tone]}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-tight text-slate-900">
                    {action.label}
                  </p>
                  <p className="mt-1 text-xs leading-snug text-slate-500">
                    {action.description}
                  </p>
                </div>
                <ArrowRight className="mt-1 h-4 w-4 flex-shrink-0 text-slate-300 transition-colors group-hover:text-slate-500" />
              </button>
            );
          })}
        </div>
      </DashboardSection>}

      {!(isHr && workspace === "APP" && hrScope === "ITC") && <DashboardSection
        eyebrow="Action Required"
        title="Needs Attention"
        description="Important HR alerts for the current scope."
      >
        <DashboardCard
          icon={
            attentionItems.length > 0 ? (
              <ShieldAlert className="h-4.5 w-4.5" />
            ) : (
              <CheckCircle className="h-4.5 w-4.5" />
            )
          }
          iconTone={attentionItems.length > 0 ? "warning" : "success"}
          title={
            attentionItems.length > 0
              ? `${attentionItems.length} item${
                  attentionItems.length === 1 ? "" : "s"
                } need attention`
              : "All clear"
          }
          description={
            attentionItems.length > 0
              ? "Review and resolve to keep records up to date."
              : "No urgent attendance issues for the selected scope."
          }
          padded={attentionItems.length === 0}
        >
          {attentionItems.length === 0 ? (
            <div className="flex items-center gap-3 rounded-lg border border-success-100 bg-success-50/60 px-4 py-3">
              <CheckCircle className="h-5 w-5 flex-shrink-0 text-success-700" />
              <p className="text-sm text-success-700">
                All clear. No urgent attendance issues for the selected scope.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {attentionItems.map((item) => {
                const Icon = item.icon;
                const tones = attentionToneClasses[item.tone];

                return (
                  <li
                    key={item.id}
                    className={`flex items-start gap-3 border-l-2 px-5 py-3.5 transition-colors ${tones.wrap}`}
                  >
                    <div
                      className={`mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg ${tones.icon}`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-5 text-slate-600">
                        {item.description}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                      onClick={item.cta.onClick}
                    >
                      {item.cta.label}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </DashboardCard>
      </DashboardSection>}

      <DashboardSection
        eyebrow="Overview"
        title="Key Attendance Metrics"
        description="Headline figures for the current scope."
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 lg:grid-cols-5">
          <StatCard
            size="sm"
            className="h-full"
            label="Employees"
            value={activeEmployeeCount}
            onClick={interactiveAdminMetrics ? () => setMetricView("employees") : undefined}
            icon={Users}
            tone="brand"
            accent
            hint="Active roster"
          />
          <StatCard
            size="sm"
            className="h-full"
            label="Late"
            value={lateRecords.length}
            onClick={interactiveAdminMetrics ? () => setMetricView("lates") : undefined}
            icon={Clock}
            tone="warning"
            accent
            hint="In selected scope"
          />
          {(isHr || interactiveAdminMetrics) && <StatCard
            size="sm"
            className="h-full"
            label="Absences"
            value={absences.length}
            onClick={interactiveAdminMetrics ? () => setMetricView("absences") : undefined}
            icon={UserX}
            tone="danger"
            accent
            hint="In selected scope"
          />}
          <StatCard
            size="sm"
            className="h-full"
            label="Memos"
            value={memoAlerts.length}
            onClick={isHr || interactiveAdminMetrics ? () => setShowPendingMemoModal(true) : undefined}
            icon={Bell}
            tone="warning"
            accent
            hint={
              unreadMemoCount > 0 ? `${unreadMemoCount} unread` : "All reviewed"
            }
          />
          {isHr && activeSuspensionCount !== null && <StatCard size="sm" className="h-full" label="Suspensions" value={activeSuspensionCount} onClick={() => navigate("/suspension?status=Active")} icon={UserRoundX} tone="brand" accent hint="Suspended today" />}
        </div>
      </DashboardSection>

      {isHr && workspace === "APP" && hrScope === "ITC" ? <DashboardProposalPanels key={`${workspace}:${hrScope}`}
        employees={employees}
        uploadedFiles={uploadedFiles}
        lateRecords={allAdjustedLateRecords}
        onExport={() => { void handleExcelExport(); }}
        attention={attentionPanel}
        upload={<DashboardCard icon={<UploadCloud className="h-4.5 w-4.5" />} iconTone="brand" title="Upload Attendance" description="Import daily biometric Excel files. Each upload is stored separately." className="h-full">
          <DragDropUpload ref={uploadRef} density="compact" onFileSelect={handleDragDropUpload} onInvalidFile={(message) => toast.error("Upload error", message)} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-border">
            <div className="flex min-w-0 items-center gap-2 text-xs text-slate-600">{uploadedRows.length > 0 && <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-surface-muted"><FileSpreadsheet size={16}/></span>}<div className="min-w-0">{uploadedRows.length ? <><p className="truncate font-medium text-slate-900" title={uploadedRows[0].fileName}>{uploadedRows[0].fileName}</p><p className="mt-0.5">{uploadedRows[0].uploadedDate} {uploadedRows[0].uploadedTime} | {uploadedRows[0].status}</p></> : <p>No attendance files uploaded yet.</p>}<p className="mt-0.5">{uploadedRows.length} uploaded file{uploadedRows.length === 1 ? "" : "s"}</p></div></div>
            {uploadedRows.length > 0 && <Button variant="secondary" size="sm" onClick={() => { setHistorySearch(""); setHistoryYear("all"); setHistoryMonth("all"); setHistoryPage(1); setShowFileHistory(true); }}>View All History</Button>}
          </div>
        </DashboardCard>}
      /> : null}
      {isHr && workspace === "WAIS" && hrScope === "MAIN" && <>
      <DashboardSection
        eyebrow="Data Management"
        title="Imports & Reports"
        description="Upload daily attendance files and export the current scope."
      >
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <DashboardCard
            className="xl:col-span-2"
            icon={<UploadCloud className="h-4.5 w-4.5" />}
            iconTone="brand"
            title="Upload Attendance"
            description="Import daily biometric Excel files. Each upload is stored separately."
          >
            <DragDropUpload
              ref={uploadRef}
              density="compact"
              onFileSelect={handleDragDropUpload}
              onInvalidFile={(message) => toast.error("Upload error", message)}
            />

            {fileName && (
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-success-100 bg-success-50 px-2.5 py-1 text-xs font-medium text-success-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {fileName} loaded
              </div>
            )}
          </DashboardCard>

          <DashboardCard
            icon={<Download className="h-4.5 w-4.5" />}
            iconTone="brand"
            title="Export Report"
            description="Generate an Excel report for the current scope."
          >
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                Current scope
              </p>
              <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                {filterLabel}
              </p>
            </div>

            <Button
              variant="primary"
              fullWidth
              leftIcon={<FileSpreadsheet className="h-4 w-4" />}
              onClick={handleExcelExport}
              className="mt-3"
            >
              Export Excel Report
            </Button>
          </DashboardCard>
        </div>
      </DashboardSection>

      <DashboardSection eyebrow="History" title="Uploaded Attendance Files" description="Manage recent imports or open the complete upload history.">
        <DashboardCard icon={<FolderOpen className="h-4.5 w-4.5" />} iconTone="neutral" title="File History" description="Attendance files sorted by upload time, newest first." padded={false}
          actions={isHr && uploadedRows.length > 0 ? <Button variant="secondary" size="sm" onClick={() => { setHistorySearch(""); setHistoryYear("all"); setHistoryMonth("all"); setHistoryPage(1); setShowFileHistory(true); }}>View All History</Button> : undefined}>
          {uploadedRows.length === 0 ? <div className="px-5 pb-5"><EmptyState icon={<FolderOpen className="h-6 w-6" />} title="No uploaded attendance files yet" description="Drop an Excel file in the Upload Attendance card above to get started." bordered /></div> : <><DataTable columns={uploadedColumns} rows={uploadedRows.slice(0, 5)} rowKey={(row) => row.id} dense /><p className="px-4 py-2 text-xs text-slate-500">Showing {Math.min(5, uploadedRows.length)} of {uploadedRows.length} uploaded files</p></>}
        </DashboardCard>
      </DashboardSection>
      </>}

      {showFileHistory && <ServiceModal hideHeaderDivider title="Complete File History" subtitle={filteredUploadedRows.length + " matching file" + (filteredUploadedRows.length === 1 ? "" : "s")} onClose={() => setShowFileHistory(false)}>
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_10rem]">
            <label className="text-xs font-medium text-slate-600">Search filename<input type="search" value={historySearch} onChange={(e) => { setHistorySearch(e.target.value); setHistoryPage(1); }} placeholder="Search files" className="mt-1 h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-slate-900 placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" /></label>
            <label className="text-xs font-medium text-slate-600">Month<select value={historyMonth} onChange={(e) => { setHistoryMonth(e.target.value); setHistoryPage(1); }} className="mt-1 h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><option value="all">All Months</option>{historyMonths.map((m) => <option key={m} value={m}>{formatMonthLabel(m)}</option>)}</select></label>
            <label className="text-xs font-medium text-slate-600">Year<select value={historyYear} onChange={(e) => { setHistoryYear(e.target.value); setHistoryMonth("all"); setHistoryPage(1); }} className="mt-1 h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><option value="all">All Years</option>{historyYears.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2"><p className="text-sm font-normal text-slate-900">{filteredUploadedRows.length} matching records</p>{isHr && uploadedRows.length > 0 && <Button variant="danger" size="sm" leftIcon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setConfirmState({ kind: "clear-all" })}>Clear All History</Button>}</div>
          <DataTable columns={uploadedColumns} rows={pagedUploadedRows} rowKey={(row) => row.id} dense emptyTitle="No matching files" emptyDescription="Try changing the filename, month, or year filters." />
          {filteredUploadedRows.length > 0 && <div className="flex items-center justify-between gap-3 text-xs text-slate-500"><span>Page {visibleHistoryPage} of {historyPageCount}</span><div className="flex gap-2"><Button variant="secondary" size="sm" disabled={visibleHistoryPage <= 1} onClick={() => setHistoryPage(Math.max(1, visibleHistoryPage - 1))}>Previous</Button><Button variant="secondary" size="sm" disabled={visibleHistoryPage >= historyPageCount} onClick={() => setHistoryPage(Math.min(historyPageCount, visibleHistoryPage + 1))}>Next</Button></div></div>}
        </div>
      </ServiceModal>}

      {showPendingMemoModal && (
        <div
          className="ui-overlay-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowPendingMemoModal(false)}
        >
          <div
            className="ui-modal-in flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg border border-danger-100 bg-danger-50 text-danger-700">
                  <Bell className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900">
                    Pending Memo Reviews
                  </h3>
                  <p className="mt-0.5 text-xs leading-snug text-slate-500">
                    Employees who reached the memo threshold in the selected scope.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowPendingMemoModal(false)}
                className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close pending memo reviews"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto">
              {memoAlerts.length === 0 ? (
                <EmptyState
                  icon={<Bell className="h-6 w-6" />}
                  title="No pending memo reviews"
                  description="No employees reached the memo threshold for the selected scope."
                  bordered={false}
                  className="py-10"
                />
              ) : (
                <DataTable
                  columns={[
                    {
                      key: "name",
                      header: "Employee",
                      className: "w-[52%] align-top",
                      headerClassName: "w-[52%]",
                      render: (row) => (
                        <div className="min-w-0">
                          <p className="break-words font-medium leading-snug text-slate-900" title={row.name}>
                            {row.name}
                          </p>
                          <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                            {row.message}
                          </p>
                        </div>
                      ),
                    },
                    {
                      key: "totalLates",
                      header: "Total Lates",
                      align: "right",
                      className: "w-[13%] align-top",
                      headerClassName: "w-[13%]",
                      render: (row) => (
                        <Badge tone="danger">{row.totalLates}</Badge>
                      ),
                    },
                    {
                      key: "totalMinutesLate",
                      header: "Late Minutes",
                      align: "right",
                      className: "w-[17%] align-top",
                      headerClassName: "w-[17%]",
                      render: (row) => (
                        <span className="tabular-nums text-sm font-semibold text-slate-900">
                          {row.totalMinutesLate}
                        </span>
                      ),
                    },
                    {
                      key: "status",
                      header: "Status",
                      className: "w-[18%] align-top",
                      headerClassName: "w-[18%]",
                      render: (row) => (
                        <Badge tone={row.isRead ? "success" : "warning"}>
                          {row.isRead ? "Reviewed" : "Needs review"}
                        </Badge>
                      ),
                    },
                  ]}
                  rows={memoAlerts}
                  rowKey={(row) => row.id}
                  dense
                />
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">
              <p className="text-xs text-slate-500">
                {memoAlerts.length} employee
                {memoAlerts.length === 1 ? "" : "s"} need memo review.
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowPendingMemoModal(false)}
                >
                  Close
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setShowPendingMemoModal(false);
                    navigate("/lates");
                  }}
                >
                  Open Late Records
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showRepeatedLatesModal && (
        <div
          className="ui-overlay-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowRepeatedLatesModal(false)}
        >
          <div
            className="ui-modal-in flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg border border-warning-100 bg-warning-50 text-warning-700">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900">
                    Employees with Repeated Lates
                  </h3>
                  <p className="mt-0.5 text-xs leading-snug text-slate-500">
                    Employees with 3 or more late arrivals in the selected scope.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowRepeatedLatesModal(false)}
                className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close repeated lates"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto">
              {repeatedLateOffenders.length === 0 ? (
                <EmptyState
                  icon={<AlertTriangle className="h-6 w-6" />}
                  title="No repeated lates"
                  description="No employees currently meet the 3+ late threshold for the selected scope."
                  bordered={false}
                  className="py-10"
                />
              ) : (
                <DataTable
                  columns={[
                    {
                      key: "name",
                      header: "Employee",
                      render: (row) => (
                        <span className="truncate font-medium text-slate-900">
                          {row.name}
                        </span>
                      ),
                    },
                    {
                      key: "totalLates",
                      header: "Total Lates",
                      align: "right",
                      render: (row) => (
                        <Badge tone="warning">{row.totalLates}</Badge>
                      ),
                    },
                    {
                      key: "totalMinutesLate",
                      header: "Late Minutes",
                      align: "right",
                      render: (row) => (
                        <span className="tabular-nums text-sm font-semibold text-slate-900">
                          {row.totalMinutesLate}
                        </span>
                      ),
                    },
                  ]}
                  rows={repeatedLateOffenders}
                  rowKey={(row) => row.name}
                  dense
                />
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">
              <p className="text-xs text-slate-500">
                {repeatedLateOffenders.length} employee
                {repeatedLateOffenders.length === 1 ? "" : "s"} flagged.
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowRepeatedLatesModal(false)}
                >
                  Close
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setShowRepeatedLatesModal(false);
                    navigate("/lates");
                  }}
                >
                  Open Late Records
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {metricView && (interactiveAdminMetrics || (metricView === "absences" && isHr)) && <ServiceModal compact compactContent title={{ employees: "Total Employees", lates: "Late Records", absences: "Absences" }[metricView]} subtitle={metricView === "employees" ? "Active roster" : `Current scope: ${filterLabel}`} onClose={() => setMetricView(null)}>
        <div className="space-y-2">
          {metricView === "employees" && activeEmployees.map((employee) => <article key={employee.id} className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-3"><EmployeeAvatar employeeId={employee.id} name={employee.fullName} profilePhotoPath={employee.profilePhotoPath} size="sm" /><div><p className="text-sm font-semibold text-slate-900">{employee.fullName}</p><p className="text-xs text-slate-500">{employee.employer}</p></div></article>)}
          {metricView === "lates" && lateRecords.map((record) => <article key={record.id} className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-3"><EmployeeAvatar employeeId={record.employeeId} name={record.name} size="sm" /><div><p className="text-sm font-semibold text-slate-900">{record.name}</p><p className="text-xs text-slate-500">{record.date} · {record.timeIn} · {record.minutesLate} minutes late</p></div></article>)}
          {metricView === "absences" && absences.map((record) => <article key={record.id} className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-3"><EmployeeAvatar employeeId={record.employeeId} name={record.name} size="sm" /><div><p className="text-sm font-semibold text-slate-900">{record.name}</p><p className="text-xs text-slate-500">{record.date} · {record.sourceType === "manual" ? "Manual absence" : "System-generated absence"}</p><p className="text-xs text-slate-600">{record.reason}</p></div></article>)}
          {(metricView === "employees" ? activeEmployees.length : metricView === "lates" ? lateRecords.length : absences.length) === 0 && <EmptyState title="No matching records" bordered={false} />}
        </div>
      </ServiceModal>}

      <ConfirmModal
        open={confirmState?.kind === "clear-all"}
        tone="danger"
        title="Move all attendance history to Trash?"
        description="This will move every uploaded file and all related late, undertime, exemption, and absence records to Trash. You can restore them later from the Recycle Bin."
        confirmLabel="Move to Trash"
        onConfirm={handleConfirm}
        onCancel={() => setConfirmState(null)}
      />

      <ConfirmModal
        open={confirmState?.kind === "delete-file"}
        tone="danger"
        title="Move this attendance file to Trash?"
        description={
          confirmState?.kind === "delete-file" ? (
            <>
              <span className="font-semibold">{confirmState.fileName}</span>{" "}
              and its generated Late / Undertime records will be moved to Trash.
              {confirmState.linkedExemptionIds.length > 0 ? <>
                <span className="mt-2 block">This file has {confirmState.linkedExemptionIds.length} linked Late Exemption record{confirmState.linkedExemptionIds.length === 1 ? "" : "s"}. Choose how to handle them:</span>
                <label className="mt-2 flex cursor-pointer items-start gap-2 font-normal"><input type="radio" name="linked-exemption-delete-choice" checked={!trashLinkedExemptions} onChange={() => setTrashLinkedExemptions(false)} className="mt-0.5 accent-blue-600" /> <span>Keep the linked exemptions active.</span></label>
                <label className="mt-1 flex cursor-pointer items-start gap-2 font-normal"><input type="radio" name="linked-exemption-delete-choice" checked={trashLinkedExemptions} onChange={() => setTrashLinkedExemptions(true)} className="mt-0.5 accent-blue-600" /> <span>Move linked exemptions to the Recycle Bin with this upload.</span></label>
              </> : <span className="mt-2 block">Manual HR records are not affected. You can restore the upload and its generated records from the Recycle Bin.</span>}
            </>
          ) : null
        }
        confirmLabel="Move to Trash"
        onConfirm={handleConfirm}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
