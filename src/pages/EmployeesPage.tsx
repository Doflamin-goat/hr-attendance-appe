import { useLocation, useNavigate } from "react-router";
import { rankComboboxOptions } from "../utils/comboboxSearch";
import { employeeCompanyDistribution, employeeDirectoryDistribution, employeePage, unifiedAdminCompany } from "../utils/employeeDirectory";
import "./employees.css";
import "./employees-refinements.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Users,
  UserPlus,
  RefreshCw,
  Plus,
  ChevronsUpDown,
  ArrowUp,
  ArrowDown,
  LayoutGrid,
  List,
  ChevronLeft,
  ChevronRight,
  UserRound,
  Pencil,
  UserRoundX,
} from "lucide-react";
import { useAttendance } from "../context/useAttendance";
import { useEmployees } from "../context/useEmployees";
import { useAuth } from "../context/useAuth";
import { usePreferences } from "../context/usePreferences";
import { operationError } from "../utils/operationFeedback";
import {
  PageHeader,
  Card,
  Input,
  Select,
  Button,
  DataTable,
  ConfirmModal,
  AlertMessage,
  SkeletonTable,
  toast,
  type Column,
} from "../components/ui";
import { EmployeeFormModal } from "../components/employees/EmployeeFormModal";
import { EmployeeAvatar } from "../components/employees/EmployeeAvatar";
import { RowActionMenu } from "../components/ui/RowActionMenu";
import {
  getEmployeeProfile,
  normalizeEmployeeName,
  preloadEmployeePhotos,
  type Employee,
  type EmployeeInput,
  type Workspace,
} from "../services/employeeService";
import { countUndertimeRecords } from "../utils/attendanceForms";
import { displayOptionalValue } from "../utils/displayValues";
import { AdminOfficeFilter } from "../components/ui/AdminOfficeFilter";
import { FilterPopover } from "../components/ui/FilterPopover";

type StatusFilter = "active" | "inactive" | "all";
type StatusFilterSelection = StatusFilter | "default";
type WorkspaceFilter = string;

const companyTones = ["bg-brand-700", "bg-sky-700", "bg-indigo-700", "bg-cyan-700", "bg-violet-700"];
const companyTone = (name: string) => companyTones[[...name].reduce((hash, char) => hash + char.charCodeAt(0), 0) % companyTones.length];

type EmployeeRow = {
  id: string;
  employee: Employee | null;
  fullName: string;
  workspace: Workspace | null;
  employer: string | null;
  employeeNumber: string | null;
  department: string | null;
  position: string | null;
  status: "active" | "inactive" | "unregistered";
  latesCount: number;
  absenceCount: number;
  lateExemptionsCount: number;
  undertimeCount: number;
};

type ConfirmState =
  | { kind: "deactivate"; id: string; name: string }
  | { kind: "restore"; id: string; name: string }
  | null;

function RowStatusBadge({ status }: { status: EmployeeRow["status"] }) {
  const label = status === "unregistered" ? "Unregistered" : status === "inactive" ? "Inactive" : "Active";
  return <span className={`employee-directory-status employee-directory-status-${status}`}><span aria-hidden="true" className="employee-directory-status-dot"/>{label}</span>;
}

function HeadcountValue({ value, animate }: { value: number; animate: boolean }) {
  const [shown, setShown] = useState(value);
  const shownRef = useRef(value);
  useEffect(() => {
    if (!animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      shownRef.current = value;
      const frame = requestAnimationFrame(() => setShown(value));
      return () => cancelAnimationFrame(frame);
    }
    const from = shownRef.current;
    const started = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - started) / 700);
      const eased = 1 - (1 - progress) ** 3;
      shownRef.current = Math.round(from + (value - from) * eased);
      setShown(shownRef.current);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, animate]);
  return <>{shown}</>;
}

export default function EmployeesPage() {
  const { preferences } = usePreferences();
  const { role, hrScope, adminOffice, adminWorkspaces, setAdminOffice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const readOnly = role === "Admin";
  const { workspace: currentWorkspace } = useAuth();
  const {
    employees,
    loading,
    error,
    refresh,
    addEmployee,
    updateEmployee,
    deactivateEmployee,
    restoreEmployee,
  } = useEmployees();

  const {
    lateRecords = [],
    exemptions = [],
    absences = [],
    generatedUndertimes = [],
    manualUndertimes = [],
  } = useAttendance();

  const savedFilters = (location.state as { directoryFilters?: { search?: string; statusFilter?: StatusFilter; workspaceFilter?: WorkspaceFilter; department?: string;  position?: string; view?: "list" | "grid"; page?: number; pageSize?: number } } | null)?.directoryFilters;
  const [search, setSearch] = useState(savedFilters?.search ?? "");
  const [distributionHidden, setDistributionHidden] = useState(true);
  const [rowEntrance, setRowEntrance] = useState(true);
  useEffect(() => { const frame=requestAnimationFrame(()=>setDistributionHidden(false)); const done=window.setTimeout(()=>setRowEntrance(false),1700); return ()=>{cancelAnimationFrame(frame);window.clearTimeout(done);}; }, []);
  const [statusFilter, setStatusFilter] = useState<StatusFilterSelection>(savedFilters?.statusFilter === "active" || !savedFilters?.statusFilter ? "default" : savedFilters.statusFilter);
  const [workspaceFilter, setWorkspaceFilter] =
    useState<WorkspaceFilter>(savedFilters?.workspaceFilter ?? "all");

  const [departmentFilter, setDepartmentFilter] = useState(savedFilters?.department ?? "all");
    const [positionFilter, setPositionFilter] = useState(savedFilters?.position ?? "all");
  const [view, setView] = useState<"list" | "grid">(savedFilters?.view ?? "list");
  const [page, setPage] = useState(savedFilters?.page ?? 1);
  const [pageSize, setPageSize] = useState(savedFilters?.pageSize ?? preferences.rows);
  useEffect(() => { if (!savedFilters?.pageSize) setPageSize(preferences.rows); }, [preferences.rows, savedFilters?.pageSize]);
  const [sortKey, setSortKey] = useState<"name" | "department" | "position" | "startDate" | "status">("name");
  const [sortDesc, setSortDesc] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"add" | "edit">("add");
  const [editing, setEditing] = useState<Employee | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [actionPending, setActionPending] = useState(false);

  const rows = useMemo<EmployeeRow[]>(() => {
    const map = new Map<string, EmployeeRow>();

    employees.forEach((emp) => {
      const status: EmployeeRow["status"] =
        emp.isDeleted || emp.employmentStatus === "inactive"
          ? "inactive"
          : "active";

      map.set(`${emp.workspace}:${normalizeEmployeeName(emp.fullName)}`, {
        id: emp.id,
        employee: emp,
        fullName: emp.hrScope === "MAIN" ? (emp.attendanceName ?? emp.fullName) : emp.fullName,
        workspace: emp.workspace,
        employer: emp.employer,
        employeeNumber: emp.employeeNumber,
        department: emp.department,
        position: emp.position,
        status,
        latesCount: 0,
        absenceCount: 0,
        lateExemptionsCount: 0,
        undertimeCount: countUndertimeRecords(emp.fullName, generatedUndertimes, manualUndertimes),
      });
      if (emp.attendanceName) {
        map.set(`${emp.workspace}:${normalizeEmployeeName(emp.attendanceName)}`, map.get(`${emp.workspace}:${normalizeEmployeeName(emp.fullName)}`)!);
      }
    });

    const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
    const findRegisteredRow = (record: { employeeId?: string; name: string; workspace?: Workspace }) => {
      if (record.employeeId) {
        const employee = employeeById.get(record.employeeId);
        if (employee) return map.get(`${employee.workspace}:${normalizeEmployeeName(employee.fullName)}`);
      }
      return map.get(`${record.workspace ?? currentWorkspace}:${normalizeEmployeeName(record.name)}`);
    };

    const ensureUnregistered = (name: string, recordWorkspace?: Workspace) => {
      const cleanName = name?.trim();
      if (!cleanName) return null;

      const key = `${recordWorkspace ?? currentWorkspace}:${normalizeEmployeeName(cleanName)}`;
      let row = map.get(key);

      if (!row) {
        row = {
          id: `unregistered-${key}`,
          employee: null,
          fullName: cleanName,
          workspace: recordWorkspace ?? null,
          employer: null,
          employeeNumber: null,
          department: null,
          position: null,
          status: "unregistered",
          latesCount: 0,
          absenceCount: 0,
          lateExemptionsCount: 0,
          undertimeCount: 0,
        };
        map.set(key, row);
      }

      return row;
    };

    lateRecords.forEach((rec) => {
      const row = findRegisteredRow(rec) ?? ensureUnregistered(rec.name, rec.workspace);
      if (row) row.latesCount += 1;
    });

    exemptions.forEach((rec) => {
      const row = findRegisteredRow(rec) ?? ensureUnregistered(rec.name, rec.workspace);
      if (row) row.lateExemptionsCount += 1;
    });

    absences.forEach((rec) => {
      const row = findRegisteredRow(rec) ?? ensureUnregistered(rec.name, rec.workspace);
      if (row) row.absenceCount += 1;
    });

    generatedUndertimes.forEach((rec) => {
      const row = findRegisteredRow(rec) ?? ensureUnregistered(rec.name, rec.workspace);
      if (row) row.undertimeCount += 1;
    });

    manualUndertimes.forEach((rec) => {
      const row = findRegisteredRow(rec) ?? ensureUnregistered(rec.name, rec.workspace);
      if (row) row.undertimeCount += 1;
    });

    return Array.from(new Set(map.values())).sort((a, b) =>
      a.fullName.localeCompare(b.fullName)
    );
  }, [
    employees,
    currentWorkspace,
    lateRecords,
    exemptions,
    absences,
    generatedUndertimes,
    manualUndertimes,
  ]);

  const unifiedAdmin = role === "Admin" && adminWorkspaces.length > 1;
  const officeEmployees = useMemo(() => unifiedAdmin && adminOffice !== "all" ? employees.filter(e => e.workspace === adminOffice) : employees, [employees, unifiedAdmin, adminOffice]);
  const displayEmployees = useMemo(() => unifiedAdmin ? officeEmployees.map(e => ({ ...e, employer: unifiedAdminCompany(e) as typeof e.employer })) : officeEmployees, [officeEmployees, unifiedAdmin]);
  const distributionEmployees = useMemo(() => unifiedAdmin && workspaceFilter !== "all" ? displayEmployees.filter(e => e.employer === workspaceFilter) : displayEmployees, [displayEmployees, unifiedAdmin, workspaceFilter]);
  const { total: totalHeadcount, app: appActiveCount, wais: waisActiveCount, inactive: inactiveEmployeeCount } = employeeDirectoryDistribution(distributionEmployees);
  const mainCompanies = useMemo(() => employeeCompanyDistribution(distributionEmployees, totalHeadcount), [distributionEmployees, totalHeadcount]);
  const availableCompanies = useMemo(() => employeeCompanyDistribution(displayEmployees).map(company => company.name), [displayEmployees]);
  const allAdminCompanies = useMemo(() => [...new Set(employees.map(unifiedAdminCompany))].filter(Boolean).sort(), [employees]);
  const distributionSegments = hrScope === "MAIN" || (role === "Admin" && adminWorkspaces.length > 1)
    ? [
        ...(unifiedAdmin ? allAdminCompanies.map((name, index) => { const company = mainCompanies.find(item => item.name === name); return { label: name, count: company?.count ?? 0, tone: companyTone(name), filter: name, percentage: company?.percentage ?? 0, colorIndex: index + 1 }; }) : mainCompanies.map((company, index) => ({ label: company.name, count: company.count, tone: companyTone(company.name), filter: company.name, percentage: company.percentage, colorIndex: index + 1 }))),
        ...((unifiedAdmin || inactiveEmployeeCount > 0) ? [{ label: "Inactive", count: inactiveEmployeeCount, tone: "bg-slate-400", filter: "inactive", percentage: totalHeadcount ? Math.round(inactiveEmployeeCount / totalHeadcount * 100) : 0, colorIndex: (unifiedAdmin ? allAdminCompanies.length : mainCompanies.length) + 1 }] : []),
      ]
    : [
        { label: "APP", count: appActiveCount, tone: "bg-brand-700", filter: "APP", percentage: totalHeadcount ? Math.round(appActiveCount / totalHeadcount * 100) : 0, colorIndex: 1 },
        { label: "WAIS", count: waisActiveCount, tone: "bg-sky-500", filter: "WAIS", percentage: totalHeadcount ? Math.round(waisActiveCount / totalHeadcount * 100) : 0, colorIndex: 2 },
        { label: "Inactive", count: inactiveEmployeeCount, tone: "bg-slate-400", filter: "inactive", percentage: totalHeadcount ? Math.round(inactiveEmployeeCount / totalHeadcount * 100) : 0, colorIndex: 3 },
      ];
  const filteredRows = useMemo(() => {
    const candidates = rows.filter((row) => {
      const effectiveStatusFilter = statusFilter === "default" ? "active" : statusFilter;
      if (effectiveStatusFilter !== "all" && row.status !== effectiveStatusFilter) return false;
      if (role === "Admin" && adminWorkspaces.length > 1 && adminOffice !== "all" && row.workspace !== adminOffice) return false;
      if (workspaceFilter !== "all" && (unifiedAdmin && row.employee ? unifiedAdminCompany(row.employee) : row.employer) !== workspaceFilter) return false;
      if (departmentFilter !== "all" && row.department !== departmentFilter) return false;
      if (positionFilter !== "all" && row.position !== positionFilter) return false;
      return true;
    });
    const ranked = rankComboboxOptions(candidates.map((row) => ({ ...row, label: [row.fullName,row.employee?.jobTitle,row.department,row.position,row.employer,row.employeeNumber].filter(Boolean).join(" ") })), search);
    if (search.trim()) return ranked;
    const field = (row: EmployeeRow) => { switch (sortKey) { case "department": return row.department ?? ""; case "position": return row.position ?? ""; case "startDate": return row.employee?.startDate ?? ""; case "status": return row.status; default: return row.fullName; } };
    return ranked.sort((a,b) => (sortDesc ? -1 : 1) * field(a).localeCompare(field(b)));
  }, [rows,search,statusFilter,workspaceFilter,departmentFilter,positionFilter,sortKey,sortDesc,role,adminWorkspaces,adminOffice,unifiedAdmin]);
  const { pageCount: totalPages, rows: pagedRows, first: firstRow, last: lastRow } = employeePage(filteredRows,page,pageSize);
  const adjacentPhotoPaths = useMemo(() => {
    const paths: string[] = [];
    for (const adjacentPage of [page + 1, page - 1]) {
      if (adjacentPage < 1 || adjacentPage > totalPages) continue;
      const start = (adjacentPage - 1) * pageSize;
      for (const row of filteredRows.slice(start, start + pageSize)) {
        if (row.employee?.profilePhotoPath) paths.push(row.employee.profilePhotoPath);
      }
    }
    return paths;
  }, [filteredRows, page, pageSize, totalPages]);
  useEffect(() => preloadEmployeePhotos(adjacentPhotoPaths), [adjacentPhotoPaths]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page,totalPages]);
  const filterSignature = JSON.stringify([search,statusFilter,workspaceFilter,departmentFilter,positionFilter,pageSize,adminOffice]);
  const previousFilterSignature = useRef(filterSignature);
  useEffect(() => { if (previousFilterSignature.current !== filterSignature) { previousFilterSignature.current = filterSignature; setPage(1); } }, [filterSignature]);
  const distinct = (key: "department" | "position") => [...new Set(employees.map((employee) => employee[key]?.trim()).filter((value): value is string => Boolean(value)))].sort();
  const directoryFilters = { search,statusFilter:statusFilter === "default" ? "active" : statusFilter,workspaceFilter,department:departmentFilter,position:positionFilter,view,page,pageSize };
  const sortable = (key: typeof sortKey, label: string) => <button type="button" onClick={() => { setSortDesc(sortKey === key && !sortDesc); setSortKey(key); }} className="inline-flex items-center gap-1.5 hover:text-brand-700">{label}{sortKey === key ? sortDesc ? <ArrowDown className="h-3 w-3 text-slate-400"/> : <ArrowUp className="h-3 w-3 text-slate-400"/> : <ChevronsUpDown className="h-3 w-3 text-slate-400"/>}</button>;

  const handleOpenAdd = () => {
    setModalMode("add");
    setEditing(null);
    setModalOpen(true);
  };

  const handleOpenEdit = async (emp: Employee) => {
    try {
      const full = await getEmployeeProfile(emp.id, emp.hrScope);
      setModalMode("edit"); setEditing(full); setModalOpen(true);
    } catch (error) { toast.error("Employee unavailable", operationError(error, "open this employee")); }
  };

  const handleOpenRegister = (name: string) => {
    setModalMode("add");
    setEditing({
      id: "",
      workspace: (currentWorkspace ?? "APP") as Workspace,
      employer: currentWorkspace === "WAIS" ? "WATTS APP" : "APP",
      hrScope: hrScope ?? "ITC",
      employeeNumber: null,
      fullName: name,
      department: null,
      position: null,
      jobTitle: null, birthDate: null, phone: null, email: null, address: null, employmentType: null, startDate: null,
      employmentStatus: "active",
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      createdAt: "",
      updatedAt: "",
      profilePhotoPath: null,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (input: EmployeeInput) => {
    if (modalMode === "add") {
      const created = await addEmployee(input);
      toast.success(
        "Employee added",
        `${input.fullName} was added to ${input.hrScope} under ${input.employer}.`
      );
      if (created.photoUploadWarning) toast.warning("Employee created without photo", created.photoUploadWarning);
    } else if (editing) {
      await updateEmployee(editing.id, input);
      toast.success("Employee updated", `${input.fullName}'s details were saved.`);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmState) return;
    setActionPending(true);

    try {
      if (confirmState.kind === "deactivate") {
        await deactivateEmployee(confirmState.id);
        toast.success(
          "Employee deactivated",
          `${confirmState.name} is now inactive. Attendance history is preserved.`
        );
      } else {
        await restoreEmployee(confirmState.id);
        toast.success(
          "Employee restored",
          `${confirmState.name} is active again.`
        );
      }
      setConfirmState(null);
    } catch (err) {
      toast.error(
        "Action failed",
        operationError(err, "update this employee")
      );
    } finally {
      setActionPending(false);
    }
  };

  const columns: Column<EmployeeRow>[] = [
    {
      key: "employee",
      header: sortable("name", "Name"),
      className: "w-[22%] align-top",
      headerClassName: "w-[22%]",
      render: (row) => (
        <div className="flex min-w-0 items-start gap-3">
          <EmployeeAvatar employeeId={row.employee?.id} name={row.fullName} profilePhotoPath={row.employee?.profilePhotoPath} />
          <div className="min-w-0"><p className="break-words font-medium leading-snug text-slate-900" title={row.fullName}>{row.fullName}</p>
            {readOnly && adminWorkspaces.length > 1 && row.workspace && <p className="text-xs text-slate-500">{row.workspace === "WAIS" ? "Main Office" : "ITC Plant"}</p>}
          </div>
        </div>
      ),
    },
    { key: "department", header: sortable("department", "Department"), render: (row) => row.department ?? "" },
    {
      key: "position",
      header: sortable("position", "Position"),
      className: "w-[21%] align-top",
      headerClassName: "w-[21%]",
      render: (row) => (
        <span className="block break-words text-sm leading-snug text-slate-700" title={displayOptionalValue(row.position)}>
          {displayOptionalValue(row.position)}
        </span>
      ),
    },
    { key: "startDate", header: sortable("startDate", "Start Date"), render: (row) => row.employee?.startDate ? new Date(row.employee.startDate + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "" },
    {
      key: "status",
      header: sortable("status", "Status"),
      className: "w-[8%] align-top",
      headerClassName: "w-[8%]",
      render: (row) => <RowStatusBadge status={row.status} />,
    },
    {
      key: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      className: "w-[5%] align-top",
      headerClassName: "w-[5%]",
      render: (row) => <RowActionMenu
        label={"Actions for " + row.fullName}
        items={[
          {
            label: "View Profile",
            icon: <UserRound className="h-4 w-4"/>,
            onSelect: () => { if (row.employee) navigate("/employees/" + row.employee.id, { state: { directoryFilters } }); },
          },
          ...(!readOnly && row.employee ? [
            {
              label: "Edit Employee",
              icon: <Pencil className="h-4 w-4"/>,
              onSelect: () => handleOpenEdit(row.employee!),
            },
            {
              label: row.status === "active" ? "Deactivate Employee" : "Restore Employee",
              icon: <UserRoundX className="h-4 w-4"/>,
              onSelect: () => setConfirmState({
                kind: row.status === "active" ? "deactivate" : "restore",
                id: row.employee!.id,
                name: row.employee!.fullName,
              }),
            },
          ] : !readOnly ? [{
            label: "Register Employee",
            icon: <UserPlus className="h-4 w-4"/>,
            onSelect: () => handleOpenRegister(row.fullName),
          }] : []),
        ]}
      />,
    },
  ];

  return (
    <div className="employee-page mx-auto w-full max-w-[1540px] space-y-5">
      <div className="employee-heading-enter"><PageHeader title="Employees" description={`People and employment details for ${role === "Admin" && adminWorkspaces.length > 1 ? "all HR offices" : hrScope === "MAIN" ? "Main Office" : "ITC Plant"}.`} actions={<><Button size="sm" variant="secondary" leftIcon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => void refresh()} disabled={loading} className="h-[31px] rounded-md px-2.5 text-[11px]">Refresh</Button>{!readOnly&&<Button size="sm" variant="primary" leftIcon={<Plus className="h-3.5 w-3.5"/>} onClick={handleOpenAdd} className="h-[31px] rounded-md px-2.5 text-[11px]">Add Employee</Button>}{readOnly&&<span className="inline-flex h-[31px] items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-600">Read-only</span>}</>} /></div>

      {error && (
        <AlertMessage
          tone="error"
          title="Could not load employees"
          message={error}
        />
      )}

      <div className={`employee-distribution mb-1 ${distributionHidden ? "is-hidden" : ""} ${unifiedAdmin ? "employee-distribution--unified" : ""}`}>
        <div className="employee-distribution-track">
          <div className="employee-distribution-segments">
          {distributionSegments.map((segment) => <div key={segment.label} className={`employee-distribution-segment segment-${segment.colorIndex} ${unifiedAdmin && !segment.count ? "is-empty" : ""}`} style={{flexGrow: distributionHidden ? 0.001 : segment.count || (totalHeadcount === 0 && !unifiedAdmin ? 1 : 0.001), flexBasis: 0}}>
            <button type="button" title={`${segment.label}: ${segment.count} employees`} aria-label={`Filter ${segment.label}: ${segment.count} employees`} onClick={() => { setStatusFilter(segment.filter === "inactive" ? "inactive" : "active"); setWorkspaceFilter(segment.filter === "inactive" ? "all" : segment.filter as WorkspaceFilter); }} className={`employee-distribution-box ${segment.tone}`}>{segment.count ? unifiedAdmin ? <><HeadcountValue value={segment.percentage} animate={preferences.animations} />%</> : `${segment.percentage}%` : ""}</button>
            <button type="button" title={`${segment.label}: ${segment.count} employees`} onClick={() => { setStatusFilter(segment.filter === "inactive" ? "inactive" : "active"); setWorkspaceFilter(segment.filter === "inactive" ? "all" : segment.filter as WorkspaceFilter); }} className="employee-distribution-label">{segment.count || !unifiedAdmin ? segment.label : ""}</button>
          </div>)}
          </div><div className="employee-distribution-headcount"><button type="button" onClick={() => { setStatusFilter("all"); setWorkspaceFilter("all"); }} className="employee-distribution-headcount-box">{unifiedAdmin ? <HeadcountValue value={totalHeadcount} animate={preferences.animations} /> : totalHeadcount}</button><span className="employee-distribution-label">Headcount</span></div>
        </div>
      </div>

      <Card padded={false} className="overflow-visible" onClickCapture={() => setRowEntrance(false)} onChangeCapture={() => setRowEntrance(false)}>
        <div className="employee-toolbar flex flex-wrap items-center gap-2 px-5 pb-4 pt-5 xl:flex-nowrap">
          <div className="employee-toolbar-search"><Input type="search" aria-label="Search employee" placeholder="Search employee" value={search} onChange={(e) => setSearch(e.target.value)} leftIcon={<Search className="h-3.5 w-3.5" />} className="h-8 rounded-md text-xs" /></div>
          <FilterPopover activeCount={Number(unifiedAdmin && adminOffice !== "all") + Number(workspaceFilter !== "all") + Number(departmentFilter !== "all") + Number(positionFilter !== "all") + Number(statusFilter !== "default")}>
            {unifiedAdmin && <div><span className="mb-1 block text-[11px] text-slate-500">HR office</span><AdminOfficeFilter /></div>}
            <div><span className="mb-1 block text-[11px] text-slate-500">Company</span><Select aria-label="Company filter" value={workspaceFilter} onChange={(e) => setWorkspaceFilter(e.target.value)} className="h-8 text-xs"><option value="all">All companies</option>{unifiedAdmin ? availableCompanies.map(name => <option key={name} value={name}>{name}</option>) : hrScope === "MAIN" ? mainCompanies.map((company) => <option key={company.name} value={company.name}>{company.name}</option>) : <><option value="APP">APP</option><option value="WAIS">WAIS</option></>}</Select></div>
            <div><span className="mb-1 block text-[11px] text-slate-500">Department</span><Select aria-label="Department filter" value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)} className="h-8 text-xs"><option value="all">All departments</option>{distinct("department").map((value)=><option key={value}>{value}</option>)}</Select></div>
            <div><span className="mb-1 block text-[11px] text-slate-500">Position</span><Select aria-label="Position filter" value={positionFilter} onChange={(e) => setPositionFilter(e.target.value)} className="h-8 text-xs"><option value="all">All positions</option>{distinct("position").map((value)=><option key={value}>{value}</option>)}</Select></div>
            <div><span className="mb-1 block text-[11px] text-slate-500">Status</span><Select aria-label="Status filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilterSelection)} className="h-8 text-xs"><option value="default">Status</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All statuses</option></Select></div>
            {(unifiedAdmin && adminOffice !== "all" || workspaceFilter !== "all" || departmentFilter !== "all" || statusFilter !== "default" || positionFilter !== "all") && <button type="button" onClick={() => { if (unifiedAdmin) setAdminOffice("all"); setWorkspaceFilter("all"); setDepartmentFilter("all"); setStatusFilter("default"); setPositionFilter("all"); }} className="text-xs font-medium text-brand-700 hover:underline">Clear filters</button>}
          </FilterPopover>
          <div className="employee-view-toggle ml-auto inline-flex shrink-0 rounded-md border border-slate-200 p-0.5 dark:border-border-strong"><button type="button" aria-label="List view" aria-pressed={view==="list"} onClick={()=>setView("list")} className={`flex h-7 w-8 items-center justify-center rounded transition-colors ${view==="list"?"bg-brand-700 text-on-brand dark:bg-brand-300 dark:text-white":"bg-transparent text-slate-500 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-surface-muted"}`}><List className="h-3.5 w-3.5"/></button><button type="button" aria-label="Grid view" aria-pressed={view==="grid"} onClick={()=>setView("grid")} className={`flex h-7 w-8 items-center justify-center rounded transition-colors ${view==="grid"?"bg-brand-700 text-on-brand dark:bg-brand-300 dark:text-white":"bg-transparent text-slate-500 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-surface-muted"}`}><LayoutGrid className="h-3.5 w-3.5"/></button></div>
        </div>

        {loading && employees.length === 0 ? <SkeletonTable rows={6} columns={6} /> : view === "list" ? (
          <div className="employee-table-enter"><DataTable columns={columns} rows={pagedRows} rowKey={(row) => row.id} dense rowEntrance={rowEntrance} className="employee-directory-table" emptyTitle="No employee found" emptyDescription="Try adjusting your search or filters." emptyIcon={<Users className="h-6 w-6" />} /></div>
        ) : (
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {pagedRows.map((row) => <div key={row.id} className="rounded-xl border border-slate-200 p-4 transition-colors hover:bg-slate-50"><div className="flex items-start justify-between"><div className="flex items-center gap-3"><EmployeeAvatar employeeId={row.employee?.id} name={row.fullName} profilePhotoPath={row.employee?.profilePhotoPath} /><div><h3 className="font-semibold text-slate-900">{row.fullName}</h3></div></div>{columns.find((column) => column.key === "actions")?.render(row, 0)}</div><p className="mt-3 text-xs text-slate-500">{row.department ?? ""}</p><p className="text-xs text-slate-500">{row.position ?? ""}</p><div className="mt-3"><RowStatusBadge status={row.status} /></div></div>)}
            {pagedRows.length === 0 && <p className="col-span-full py-10 text-center text-sm text-slate-500">No employee found. Try adjusting your filters.</p>}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs text-slate-500">
          <div className="flex items-center gap-3"><span>Showing {firstRow}–{lastRow} of {filteredRows.length}</span><label className="flex items-center gap-1.5">Rows <select aria-label="Employees per page" value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))} className="rounded-md border border-slate-200 bg-white px-2 py-1 text-slate-700"><option>10</option><option>25</option><option>50</option></select></label></div>
          <div className="flex items-center gap-1"><button aria-label="Previous page" type="button" disabled={page <= 1} onClick={() => setPage(page-1)} className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 hover:border-brand-400 disabled:opacity-40"><ChevronLeft className="h-3.5 w-3.5"/></button>{Array.from({length:totalPages},(_,index)=>index+1).filter((number)=>totalPages<=7||number===1||number===totalPages||Math.abs(number-page)<=1).map((number)=><button key={number} type="button" aria-current={page===number ? "page" : undefined} onClick={()=>setPage(number)} className={`h-7 min-w-7 rounded-full border px-2 ${page===number ? "border-brand-600 text-brand-700" : "border-transparent hover:border-slate-300"}`}>{number}</button>)}<button aria-label="Next page" type="button" disabled={page >= totalPages} onClick={() => setPage(page+1)} className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 hover:border-brand-400 disabled:opacity-40"><ChevronRight className="h-3.5 w-3.5"/></button></div>
        </div>
      </Card>



      {!readOnly && <EmployeeFormModal
        open={modalOpen}
        mode={modalMode}
        defaultWorkspace={currentWorkspace ?? null}
        hrScope={hrScope ?? "ITC"}
        initial={editing}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSubmit}
      />}

      {!readOnly && <ConfirmModal
        open={confirmState?.kind === "deactivate"}
        tone="danger"
        title="Deactivate this employee?"
        description={
          confirmState?.kind === "deactivate" ? (
            <>
              <span className="font-semibold">{confirmState.name}</span> will
              be marked as inactive. Their past attendance, late records,
              absences, exemptions, and undertime history will be preserved.
            </>
          ) : null
        }
        confirmLabel="Deactivate"
        loading={actionPending && confirmState?.kind === "deactivate"}
        onConfirm={handleConfirmAction}
        onCancel={() => (actionPending ? null : setConfirmState(null))}
      />}

      {!readOnly && <ConfirmModal
        open={confirmState?.kind === "restore"}
        tone="primary"
        title="Restore this employee?"
        description={
          confirmState?.kind === "restore" ? (
            <>
              <span className="font-semibold">{confirmState.name}</span> will
              be set back to active status.
            </>
          ) : null
        }
        confirmLabel="Restore"
        loading={actionPending && confirmState?.kind === "restore"}
        onConfirm={handleConfirmAction}
        onCancel={() => (actionPending ? null : setConfirmState(null))}
      />}
    </div>
  );
}
