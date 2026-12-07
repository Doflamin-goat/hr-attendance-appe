import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CalendarDays, ChevronDown, Mail, MapPin, Pencil, Phone } from "lucide-react";
import { Link, useLocation, useParams } from "react-router";
import { useAuth } from "../context/useAuth";
import { useAttendance } from "../context/useAttendance";
import { useEmployees } from "../context/useEmployees";
import { EmployeeAvatar } from "../components/employees/EmployeeAvatar";
import { EmployeeFormModal } from "../components/employees/EmployeeFormModal";
import { AlertMessage, Button } from "../components/ui";
import { loadEmployeeAttendanceProfile, type EmployeeAttendanceEntry } from "../services/employeeProfileService";
import { listEmployeeLeaveAdjustments, listEmployeeVLEntitlements, listLeaveHistoryRequests, type EmployeeLeaveAdjustment, type EmployeeVLEntitlement, type LeaveRequest } from "../services/leaveService";
import { formatLeaveNormalizedUnits, formatLeaveRequestDuration, leaveBucketTotals } from "../utils/leaveRules";
import { getEmployeeProfile, type Employee, type EmployeeInput } from "../services/employeeService";
import { formatEmployeePhone } from "../utils/employeePhone";
import { usePreferences } from "../context/usePreferences";
import { formatPreferredDate, formatPreferredTime } from "../utils/displayPreferences";
import { listSuspensions, type SuspensionRecord } from "../services/suspensionService";
import { offenseLabel } from "../utils/suspensionModel";
import "./employees.css";

type Tab = "Overview" | "Attendance" | "Leave" | "Suspension";
const display = (value: string | null | undefined) => value?.trim() || "";
const panel = "rounded-2xl border border-slate-200 bg-white shadow-sm";
export default function EmployeeProfilePage() {
  const { preferences } = usePreferences();
  const prettyDate = (value: string | null | undefined) => formatPreferredDate(value, preferences.dateFormat);
  const { id } = useParams();
  const location = useLocation();
  const { role, hrScope, adminWorkspaces } = useAuth();
  const { mainDailyAttendance } = useAttendance();
  const { employees, loading, updateEmployee } = useEmployees();
  const directoryEmployee = employees.find((item) => item.id === id && (role === "Admin" || item.hrScope === hrScope));
  const [profile,setProfile] = useState<Employee|null>(null);
  const [profileError,setProfileError] = useState<string|null>(null);
  const employee = profile?.id === directoryEmployee?.id ? profile : directoryEmployee;
  useEffect(() => { if (!directoryEmployee) return; let current=true; getEmployeeProfile(directoryEmployee.id,directoryEmployee.hrScope).then((full)=>{if(current)setProfile(full);}).catch((error)=>{if(current)setProfileError(error instanceof Error ? error.message : "Profile unavailable.");}); return ()=>{current=false;}; },[directoryEmployee]);
  const [tab,setTab] = useState<Tab>("Overview");
  const [editing,setEditing] = useState(false);
  const [attendance,setAttendance] = useState<EmployeeAttendanceEntry[]>([]);
  const [attendanceError,setAttendanceError] = useState<string|null>(null);
  const [attendanceLoading,setAttendanceLoading] = useState(true);
  const [history,setHistory] = useState<LeaveRequest[]>([]);
  const [adjustments,setAdjustments] = useState<EmployeeLeaveAdjustment[]>([]);
  const [entitlements,setEntitlements] = useState<EmployeeVLEntitlement[]>([]);
  const [leaveError,setLeaveError] = useState<string|null>(null);
  const [vlError,setVlError] = useState(false);
  const [vlLoading,setVlLoading] = useState(true);
  const [leaveLoading,setLeaveLoading] = useState(true);
  const [recordType,setRecordType] = useState("all");
  const [month,setMonth] = useState("all");
  const [year,setYear] = useState("all");
  const [attendancePage,setAttendancePage] = useState(1);
  const [attendanceView,setAttendanceView] = useState<"daily"|"exceptions">("daily");
  const [leavePage,setLeavePage] = useState(1);
  const [suspensions,setSuspensions] = useState<SuspensionRecord[]>([]);
  const [suspensionError,setSuspensionError] = useState("");
  useEffect(() => { if (tab !== "Suspension" || role !== "HR" || !id) return; let current=true; listSuspensions().then(rows => { if (current) { setSuspensions(rows.filter(row => row.employeeId === id)); setSuspensionError(""); } }).catch(error => { if (current) setSuspensionError(error instanceof Error ? error.message : "Suspension history unavailable"); }); return () => { current=false; }; }, [tab,role,id]);
  useEffect(() => {
    if (!employee) return;
    let current=true;
    queueMicrotask(()=>{if(current){setAttendanceLoading(true);setAttendanceError(null);}});
    loadEmployeeAttendanceProfile(employee).then((data)=>{if(current)setAttendance(data);}).catch((error)=>{if(current)setAttendanceError(error instanceof Error ? error.message : "Attendance history unavailable.");}).finally(()=>{if(current)setAttendanceLoading(false);});
    return ()=>{current=false;};
  },[employee]);
  useEffect(() => {
    if (!employee) return;
    let current=true; queueMicrotask(()=>{if(current){setLeaveLoading(true);setVlLoading(true);setLeaveError(null);}});
    Promise.all([listLeaveHistoryRequests(employee.workspace),listEmployeeLeaveAdjustments(employee.workspace)])
      .then(([all,changes])=>{if(current){setHistory(all.filter((item)=>item.employeeId===employee.id));setAdjustments(changes.filter((item)=>item.employeeId===employee.id));}})
      .catch((error)=>{if(current)setLeaveError(error instanceof Error ? error.message : "Leave history unavailable.");}).finally(()=>{if(current)setLeaveLoading(false);});
    listEmployeeVLEntitlements(employee.workspace).then((all)=>{if(current){setEntitlements(all.filter((item)=>item.employeeId===employee.id));setVlError(false);}}).catch(()=>{if(current)setVlError(true);}).finally(()=>{if(current)setVlLoading(false);});
    return ()=>{current=false;};
  },[employee]);
  const filtered = useMemo(()=>attendance.filter((item)=>(recordType==="all"||item.type===recordType)&&(month==="all"||item.date.slice(5,7)===month)&&(year==="all"||item.date.slice(0,4)===year)),[attendance,recordType,month,year]);
  const isMainUnified = role === "Admin" && adminWorkspaces.length > 1 && employee?.workspace === "WAIS";
  const dailyAttendance = useMemo(()=>isMainUnified && employee ? mainDailyAttendance.filter(record=>record.employeeId===employee.id).sort((a,b)=>b.workDate.localeCompare(a.workDate)) : [],[isMainUnified,employee,mainDailyAttendance]);
  const filteredDaily = dailyAttendance.filter(record=>(month==="all"||record.workDate.slice(5,7)===month)&&(year==="all"||record.workDate.slice(0,4)===year));
  const attendanceTypes=[...new Set(attendance.map((item)=>item.type))].sort();
  const years=[...new Set(attendance.map((item)=>item.date.slice(0,4)))].filter(Boolean).sort().reverse();
  const attendancePages=Math.max(1,Math.ceil(filtered.length/10));
  const leavePages=Math.max(1,Math.ceil(history.length/10));
  const currentYear=new Date().getFullYear();
  const leaveBalances=employee ? (["SIL","VL"] as const).map((type)=>{
    const adjustment=adjustments.find((item)=>item.leaveYear===currentYear)?.adjustmentMinutes??0;
    const entitlement=entitlements.find((item)=>item.leaveYear===currentYear)?.entitlementUnits??null;
    return { type, ...leaveBucketTotals(history,currentYear,type,adjustment,entitlement) };
  }) : [];
  if (loading && !employee) return <p className="p-8 text-sm text-slate-500">Loading employee profile...</p>;
  if (!employee) return <div className="space-y-3 p-6"><p className="text-slate-700">Employee not found in this HR scope.</p><Link to={"/employees"+location.search} state={location.state} className="text-brand-700">Back to Employees</Link></div>;
  const status=employee.isDeleted||employee.employmentStatus==="inactive" ? "inactive":"active";
  const statusLabel=status==="active"?"Active":"Inactive";
  const info=(label:string,value:string,Icon?:typeof Phone)=><div className="flex items-start gap-3 py-2 text-sm"><div className="mt-0.5 w-5 shrink-0 text-slate-400">{Icon&&<Icon className="h-4 w-4"/>}</div><div className="min-w-0"><p className="text-xs text-slate-500">{label}</p><p className="break-words font-medium text-slate-800">{value}</p></div></div>;
  return <div className="employee-page mx-auto w-full max-w-[1450px] space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><Link to={"/employees"+location.search} state={location.state} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-brand-700"><ArrowLeft className="h-3.5 w-3.5"/> Employees / {employee.fullName}</Link><h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">{employee.fullName}</h1></div>{role==="HR"&&<Button size="sm" leftIcon={<Pencil className="h-3.5 w-3.5"/>} onClick={()=>setEditing(true)}>Edit Profile</Button>}</div>
    {profileError && <AlertMessage tone="error" message={profileError} />}
    <div className="grid items-start gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
      <aside className={panel+" overflow-hidden"}><div className="h-24 bg-gradient-to-r from-brand-700 via-brand-600 to-sky-400"/><div className="px-5 pb-5"><div className="-mt-10 relative w-fit rounded-full border-4 border-white bg-white"><EmployeeAvatar employeeId={employee.id} name={employee.fullName} profilePhotoPath={employee.profilePhotoPath} size="lg"/></div><h2 className="mt-3 text-lg font-semibold text-slate-900">{employee.fullName}</h2>{display(employee.position)&&<p className="text-sm text-slate-500">{display(employee.position)}</p>}<div className="mt-3 flex flex-wrap items-center gap-2 text-xs"><span className="rounded-full bg-brand-50 px-2 py-1 text-brand-700">{employee.employer}</span><span className={`employee-directory-status employee-directory-status-${status}`}><span aria-hidden="true" className="employee-directory-status-dot"/>{statusLabel}</span></div><div className="mt-5 border-t border-slate-200 pt-4"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Basic Information</h3>{info("Birthday",prettyDate(employee.birthDate),CalendarDays)}{info("Phone",display(formatEmployeePhone(employee.phone)),Phone)}{info("Email",display(employee.email),Mail)}{info("Address",display(employee.address),MapPin)}</div></div></aside>
      <section className={panel+" min-w-0 overflow-hidden"}><div role="tablist" aria-label="Employee profile" className="flex gap-1 border-b border-slate-200 p-2">{(["Overview","Attendance","Leave",...(role==="HR"?["Suspension" as const]:[])] as Tab[]).map((item)=><button key={item} role="tab" aria-selected={tab===item} onClick={()=>setTab(item)} className={"employee-profile-tab rounded-lg px-4 py-2 text-sm font-medium "+(tab===item?"bg-brand-50 text-brand-700":"text-slate-500 hover:bg-slate-50")}>{item}</button>)}</div>
      <div key={tab} className="employee-tab-content p-4 sm:p-5">{tab==="Overview"&&<><h2 className="mb-3 font-semibold text-slate-900">Employment Information</h2><div className="grid gap-x-6 sm:grid-cols-2">{info("Company",employee.employer)}{info("Department",display(employee.department))}{info("Position",display(employee.position))}{info("Start Date",prettyDate(employee.startDate))}</div></>}
      {tab==="Suspension"&&role==="HR"&&<div><h2 className="font-semibold text-slate-900">Suspension History</h2>{suspensionError&&<p role="alert" className="mt-3 text-sm text-danger-600">{suspensionError}</p>}{!suspensionError&&suspensions.length===0&&<p className="mt-3 text-sm text-slate-500">No Suspension history for this employee.</p>}<div className="mt-3 space-y-2">{suspensions.map(record=><div key={record.id} className="rounded-xl border border-slate-200 p-3 text-sm dark:border-border"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-slate-900">{record.dates.filter(date=>date.state==="effective").map(date=>prettyDate(date.date)).join(", ")}</strong><span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-700">{record.status}</span></div><p className="mt-1 text-slate-600">{offenseLabel(record.offenseNumber)} · {record.dates.filter(date=>date.state==="effective").length} days</p><Link to="/suspension" className="mt-2 inline-block text-xs font-medium text-brand-700">View Details →</Link></div>)}</div></div>}
            {tab==="Attendance" && isMainUnified && <div className="mt-1 inline-flex gap-1 rounded-lg border border-slate-200 p-1" role="group" aria-label="Attendance view"><button type="button" aria-pressed={attendanceView==="daily"} onClick={()=>setAttendanceView("daily")} className={`rounded-md px-3 py-1.5 text-xs font-medium ${attendanceView==="daily"?"bg-brand-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Daily Attendance</button><button type="button" aria-pressed={attendanceView==="exceptions"} onClick={()=>setAttendanceView("exceptions")} className={`rounded-md px-3 py-1.5 text-xs font-medium ${attendanceView==="exceptions"?"bg-brand-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Attendance Exceptions</button></div>}
      {tab==="Attendance" && isMainUnified && attendanceView==="daily" && <div className="mt-4"><h2 className="font-semibold text-slate-900">Daily Attendance</h2><p className="mt-1 text-xs text-slate-500">Verified MAIN daily records linked to this employee ID. Read-only.</p><div className="mt-4 flex gap-2"><div className="employee-filter-wrap"><select aria-label="Daily Attendance Month" value={month} onChange={e=>setMonth(e.target.value)} className="employee-filter"><option value="all">All Months</option>{Array.from({length:12},(_,i)=>String(i+1).padStart(2,"0")).map(m=><option key={m} value={m}>{new Date(2020,Number(m)-1).toLocaleString("en-US",{month:"long"})}</option>)}</select><ChevronDown className="employee-filter-chevron"/></div><div className="employee-filter-wrap"><select aria-label="Daily Attendance Year" value={year} onChange={e=>setYear(e.target.value)} className="employee-filter"><option value="all">All Years</option>{[...new Set(dailyAttendance.map(r=>r.workDate.slice(0,4)))].sort().reverse().map(y=><option key={y}>{y}</option>)}</select><ChevronDown className="employee-filter-chevron"/></div></div><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead><tr className="border-b border-slate-200 text-slate-500">{["Date","First In","Last Out","Status"].map(h=><th key={h} className="px-2 py-2 font-semibold">{h}</th>)}</tr></thead><tbody>{filteredDaily.map(record=><tr key={record.id ?? `${record.employeeId}:${record.workDate}`} className="border-b border-slate-100 text-slate-700"><td className="px-2 py-3">{prettyDate(record.workDate)}</td><td className="px-2 py-3">{formatPreferredTime(record.firstIn,preferences.timeFormat)}</td><td className="px-2 py-3">{formatPreferredTime(record.lastOut,preferences.timeFormat)}</td><td className="px-2 py-3">{record.status === "missing_checkout" ? "Missing Checkout" : record.status === "unmatched_employee" ? "Unmatched Employee" : "Complete"}</td></tr>)}</tbody></table>{!filteredDaily.length&&<p className="py-8 text-center text-sm text-slate-500">No verified daily attendance for this selection.</p>}</div></div>}      {tab==="Attendance"&&(!isMainUnified || attendanceView==="exceptions")&&<><h2 className="font-semibold text-slate-900">Attendance</h2><p className="mt-1 text-xs text-slate-500">Verified records linked to this employee ID. Read-only.</p>{attendanceError&&<AlertMessage tone="error" message={attendanceError}/>}<div className="mt-4 flex flex-wrap gap-2">{attendanceTypes.map((type)=><button key={type} onClick={()=>{setRecordType(type);setAttendancePage(1);}} className="rounded-lg border border-slate-200 px-3 py-2 text-left text-xs text-slate-600 hover:border-brand-500"><strong className="block text-base text-slate-900">{attendance.filter((item)=>item.type===type).length}</strong>{type}</button>)}</div><div className="mt-4 grid gap-2 sm:grid-cols-3">{[
        <div className="employee-filter-wrap" key="type"><select aria-label="Attendance record type" value={recordType} onChange={(e)=>{setRecordType(e.target.value);setAttendancePage(1);}} className="employee-filter"><option value="all">All records</option>{attendanceTypes.map(type=><option key={type}>{type}</option>)}</select><ChevronDown aria-hidden="true" className="employee-filter-chevron"/></div>,
        <div className="employee-filter-wrap" key="month"><select aria-label="Attendance month" value={month} onChange={(e)=>{setMonth(e.target.value);setAttendancePage(1);}} className="employee-filter"><option value="all">All months</option>{Array.from({length:12},(_,i)=>String(i+1).padStart(2,"0")).map(m=><option key={m} value={m}>{new Date(2020,Number(m)-1).toLocaleString("en-US",{month:"long"})}</option>)}</select><ChevronDown aria-hidden="true" className="employee-filter-chevron"/></div>,
        <div className="employee-filter-wrap" key="year"><select aria-label="Attendance year" value={year} onChange={(e)=>{setYear(e.target.value);setAttendancePage(1);}} className="employee-filter"><option value="all">All years</option>{years.map(y=><option key={y}>{y}</option>)}</select><ChevronDown aria-hidden="true" className="employee-filter-chevron"/></div>
      ]}</div>{attendanceLoading?<p className="mt-5 text-sm text-slate-500">Loading attendance history...</p>:<><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead><tr className="border-b border-dashed border-slate-200 text-slate-500">{["Date","Record type","Actual time","Duration / minutes","Status","Details"].map(h=><th key={h} className="px-2 py-2 font-semibold">{h}</th>)}</tr></thead><tbody>{filtered.slice((attendancePage-1)*10,attendancePage*10).map(item=><tr key={item.id} className="border-b border-slate-100 text-slate-700"><td className="px-2 py-3">{prettyDate(item.date)}</td><td className="px-2 py-3 font-medium">{item.type}</td><td className="px-2 py-3">{item.time}</td><td className="px-2 py-3">{item.duration}</td><td className="px-2 py-3">{item.status}</td><td className="px-2 py-3">{item.details}</td></tr>)}</tbody></table>{!filtered.length&&<p className="py-8 text-center text-sm text-slate-500">No linked attendance records for this selection.</p>}</div><div className="mt-3 flex justify-end gap-2 text-xs"><button disabled={attendancePage<=1} onClick={()=>setAttendancePage(attendancePage-1)}>Previous</button><span>{attendancePage} / {attendancePages}</span><button disabled={attendancePage>=attendancePages} onClick={()=>setAttendancePage(attendancePage+1)}>Next</button></div></>}</>}
      {tab==="Leave"&&<><h2 className="font-semibold text-slate-900">Leave balances: {currentYear}</h2>{leaveError&&<AlertMessage tone="error" message={leaveError}/>}{leaveLoading ? <p className="mt-3 text-sm text-slate-500">Loading Leave balances...</p> : leaveError ? null : <div className="mt-3 grid gap-3 sm:grid-cols-2">{leaveBalances.map(bucket=><div key={bucket.type} className="rounded-xl border border-slate-200 p-3 text-sm"><p className="font-semibold text-slate-900">{bucket.type}</p><p className="mt-2 text-slate-600">Remaining: {bucket.type==="VL"&&(vlError||vlLoading)?vlError?"Unavailable":"Loading...":bucket.entitled?formatLeaveNormalizedUnits(bucket.remainingUnits):"Not entitled"}</p><p className="text-slate-600">Pending: {bucket.type==="VL"&&(vlError||vlLoading)?vlError?"Unavailable":"Loading...":formatLeaveNormalizedUnits(bucket.pendingUnits)}</p><p className="text-slate-600">Available after pending: {bucket.type==="VL"&&(vlError||vlLoading)?vlError?"Unavailable":"Loading...":bucket.entitled?formatLeaveNormalizedUnits(bucket.availableUnits):"Not entitled"}</p></div>)}</div>}<h2 className="mt-6 font-semibold text-slate-900">Leave History</h2><div className="mt-3 space-y-2">{history.slice((leavePage-1)*10,leavePage*10).map(item=><div key={item.id} className="rounded-xl border border-slate-200 p-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><strong className="text-slate-900">{prettyDate(item.leaveDate)} / {item.leaveType}</strong><span className="employee-status employee-status-inactive">{item.status}</span></div><p className="mt-1 text-slate-600">{formatPreferredTime(item.startTime,preferences.timeFormat)} to {formatPreferredTime(item.endTime,preferences.timeFormat)} / {formatLeaveRequestDuration(item.leaveDate,item.startTime,item.endTime,item.durationMinutes)}</p><p className="mt-1 text-slate-700">{item.reason}</p><details className="mt-2 text-xs text-slate-500"><summary className="cursor-pointer">Details</summary><p>Informed: {item.informedParties.join(", ")}</p><p>Reviewed: {prettyDate(item.reviewedAt)}</p><p>{item.reviewRemarks}</p></details></div>)}{!history.length&&!leaveError&&!leaveLoading&&<p className="py-5 text-sm text-slate-500">No Leave history for this employee.</p>}</div><div className="mt-3 flex justify-end gap-2 text-xs"><button disabled={leavePage<=1} onClick={()=>setLeavePage(leavePage-1)}>Previous</button><span>{leavePage} / {leavePages}</span><button disabled={leavePage>=leavePages} onClick={()=>setLeavePage(leavePage+1)}>Next</button></div></>}
      </div></section></div>
    {role==="HR"&&<EmployeeFormModal open={editing} mode="edit" defaultWorkspace={employee.workspace} hrScope={employee.hrScope} initial={employee} onClose={()=>setEditing(false)} onSubmit={async(input:EmployeeInput)=>{const updated=await updateEmployee(employee.id,input); setProfile(updated);}}/>}
  </div>;
}
