import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import ExcelJS from "exceljs";
import { BriefcaseBusiness, ClipboardCheck, Clock3, FileSpreadsheet, ShieldCheck, UserX, Users } from "lucide-react";
import { useAuth } from "../../context/useAuth";
import { useEmployees } from "../../context/useEmployees";
import { useAttendance } from "../../context/useAttendance";
import { supabase } from "../../lib/supabase";
import { loadCrossWorkspaceExemptionWorkflowData } from "../../services/attendanceService";
import { appendComprehensiveReport } from "../../utils/comprehensiveReport";
import { AdminOfficeFilter } from "../ui/AdminOfficeFilter";
import { activeAdminOffices } from "../ui/activeAdminOffices";
import { Button, DashboardCard, PageHeader, StatCard } from "../ui";

type OfficeRow = { id: string; workspace: "APP" | "WAIS" };
type ApprovalRow = OfficeRow & { id: string; employee_id: string; employee_name: string; submitted_at: string };
type FileRow = OfficeRow & { id: string; file_name: string; uploaded_at: string };
const officeLabel = (office: "APP" | "WAIS") => office === "APP" ? "ITC Plant" : "Main Office";

export function UnifiedAdminDashboard() {
  const { adminWorkspaces, adminOffice } = useAuth();
  const { employees } = useEmployees();
  const { lateRecords, absences } = useAttendance();
  const navigate = useNavigate();
  const offices = useMemo(() => activeAdminOffices(adminWorkspaces, adminOffice), [adminWorkspaces, adminOffice]);
  const [pendingLeave, setPendingLeave] = useState<ApprovalRow[]>([]);
  const [pendingExemptions, setPendingExemptions] = useState<ApprovalRow[]>([]);
  const [files, setFiles] = useState<FileRow[]>([]);
  const [activeServices, setActiveServices] = useState<OfficeRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const visibleEmployees = employees.filter((e) => offices.includes(e.workspace));
  const officeEmployeeIds = new Set(employees.filter((e) => offices.includes(e.workspace)).map((e) => e.id));
  const visibleLeaves = pendingLeave;
  const visibleExemptions = pendingExemptions;
  const visibleLates = lateRecords.filter((record) => record.workspace ? offices.includes(record.workspace) : Boolean(record.employeeId && officeEmployeeIds.has(record.employeeId)));
  const visibleAbsences = absences.filter((record) => record.workspace ? offices.includes(record.workspace) : Boolean(record.employeeId && officeEmployeeIds.has(record.employeeId)));
  const visibleServices = activeServices.filter((service) => offices.includes(service.workspace));

  useEffect(() => {
    if (!supabase || !offices.length) return;
    let active = true;
    const load = async () => {
      const [leave, exemptions, uploads, services] = await Promise.all([
        supabase!.from("leave_requests").select("id,workspace,employee_id,employee_name,submitted_at").in("workspace", offices).eq("status", "pending").eq("is_deleted", false),
        supabase!.from("exemptions").select("id,workspace,employee_id,employee_name,submitted_at").in("workspace", offices).eq("approval_status", "pending").eq("is_deleted", false),
        supabase!.from("uploaded_files").select("id,workspace,file_name,uploaded_at").in("workspace", offices).eq("is_deleted", false).order("uploaded_at", { ascending: false }).limit(6),
        supabase!.from("service_events").select("id,workspace").in("workspace", offices).eq("is_deleted", false).eq("status", "in_service"),
      ]);
      if (!active) return;
      if (leave.error || exemptions.error || uploads.error || services.error) {
        setError(leave.error?.message ?? exemptions.error?.message ?? uploads.error?.message ?? services.error?.message ?? "Could not load Admin overview.");
        return;
      }
      setError(null);
      setPendingLeave((leave.data ?? []) as ApprovalRow[]);
      setPendingExemptions((exemptions.data ?? []) as ApprovalRow[]);
      setFiles((uploads.data ?? []) as FileRow[]);
      setActiveServices((services.data ?? []) as OfficeRow[]);
    };
    void load();
    return () => { active = false; };
  }, [offices]);

  const exportOffice = async () => {
    if (adminOffice === "all") return;
    setExporting(true); setError(null);
    try {
      const workbook = new ExcelJS.Workbook();
      const workflow = await loadCrossWorkspaceExemptionWorkflowData(adminOffice);
      await appendComprehensiveReport(workbook, { workspace: adminOffice, role: "Admin",
        exemptions: workflow.exemptions, month: "all", day: "all", scopeLabel: officeLabel(adminOffice) });
      const buffer = await workbook.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buffer as BlobPart], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a"); link.href = url;
      link.download = `Admin-Report-${adminOffice}.xlsx`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not export the selected office report."); }
    finally { setExporting(false); }
  };

  return <div className="space-y-6 ui-fade-in-up">
    <PageHeader title="Admin Overview" description="Review HR operations across your authorized offices."
      actions={<AdminOfficeFilter />} />
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
      <StatCard label="Employees" value={visibleEmployees.filter((e) => !e.isDeleted && e.employmentStatus === "active").length} icon={Users} tone="brand" size="sm" accent hint="Active in selected scope" />
      <StatCard label="Late" value={visibleLates.length} icon={Clock3} tone="info" size="sm" accent hint="Attendance exceptions" />
      <StatCard label="Absences" value={visibleAbsences.length} icon={UserX} tone="danger" size="sm" accent hint="Recorded absences" />
      <StatCard label="Approvals" value={visibleLeaves.length + visibleExemptions.length} icon={ClipboardCheck} tone="warning" size="sm" accent hint="Awaiting review" />
      <StatCard label="Service" value={visibleServices.length} icon={BriefcaseBusiness} tone="success" size="sm" accent hint="In service" />
    </div>
    <div className="grid items-stretch gap-4 lg:grid-cols-2">
      <DashboardCard title="Pending Approvals" icon={<ShieldCheck className="h-4 w-4" />} description="Review requests in their own office scope." className="h-full">
        <div className="space-y-2">{[...visibleLeaves.map((r) => ({ ...r, kind: "Leave" })), ...visibleExemptions.map((r) => ({ ...r, kind: "Exemption" }))]
          .sort((a,b) => b.submitted_at.localeCompare(a.submitted_at)).slice(0, 6).map((row) =>
            <div key={`${row.kind}-${row.id}`} className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-slate-50 dark:hover:bg-slate-800">
              <span className="font-medium text-slate-900">{row.employee_name} · {row.kind}</span><span className="text-xs text-slate-500">{officeLabel(row.workspace)}</span>
            </div>)}
          {visibleLeaves.length + visibleExemptions.length === 0 && <p className="text-sm text-slate-500">No pending approvals.</p>}
        </div>
        <Button className="mt-4" size="sm" onClick={() => navigate("/approvals")}>Review Approvals</Button>
      </DashboardCard>
      <DashboardCard title="Recent Attendance Uploads" icon={<FileSpreadsheet className="h-4 w-4" />} iconTone="info" description="Recent files in the selected offices." className="h-full">
        <div className="space-y-2">{files.filter((f) => offices.includes(f.workspace)).map((file) =>
          <div key={file.id} className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-slate-50 dark:hover:bg-slate-800">
            <span className="min-w-0 truncate font-medium text-slate-900">{file.file_name}</span><span className="shrink-0 text-xs text-slate-500">{officeLabel(file.workspace)}</span>
          </div>)}{files.length === 0 && <p className="text-sm text-slate-500">No uploads in this scope.</p>}</div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => navigate("/service")}>Open Service</Button>
          <Button size="sm" variant="secondary" disabled={adminOffice === "all" || exporting}
            title={adminOffice === "all" ? "Select one HR office to export its report" : undefined}
            onClick={() => void exportOffice()}>{exporting ? "Exporting…" : "Export Office Report"}</Button>
        </div>
      </DashboardCard>
    </div>
  </div>;
}
