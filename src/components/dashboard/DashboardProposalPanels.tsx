import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BriefcaseBusiness, ChevronDown, Clock3, FileSpreadsheet, UserPlus, Users } from "lucide-react";
import { useAuth } from "../../context/useAuth";
import type { LateRecord, UploadedAttendanceFile } from "../../context/AttendanceContext";
import type { Employee } from "../../services/employeeService";
import { addDays, formatCalendarTime, manilaStamp, type CalendarEvent } from "../../utils/calendarModel";
import { employeePunctualityChange, employeePunctualityCoverage, employeePunctualitySeries, formatDashboardDate, upcomingBirthday } from "../../utils/dashboardInsights";
import { loadCalendar } from "../../services/calendarService";
import { listLeaveRequests, type LeaveRequest } from "../../services/leaveService";
import { listServiceEvents, type ServiceEvent } from "../../services/serviceService";
import { PersonalTasks } from "./PersonalTasks";
import { EmployeeAvatar } from "../employees/EmployeeAvatar";
import { DashboardCard } from "../ui";

const card = "rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-border dark:bg-surface";
const shortDate = formatDashboardDate;
const timestamp = (value: string) => { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toLocaleString("en-PH", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "Date unavailable"; };

type Activity = { id: string; title: string; at: string };
type Props = {
  upload: ReactNode;
  attention: ReactNode;
  employees: Employee[];
  uploadedFiles: UploadedAttendanceFile[];
  lateRecords: LateRecord[];
  onExport: () => void;
};

export function DashboardProposalPanels({ upload, attention, employees, uploadedFiles, lateRecords, onExport }: Props) {
  const { workspace, hrScope, user } = useAuth();
  const navigate = useNavigate();
  const today = manilaStamp(new Date().toISOString()).date;
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [services, setServices] = useState<ServiceEvent[]>([]);
  const [sourceError, setSourceError] = useState("");
  const [openPanel, setOpenPanel] = useState("birthdays");
  useEffect(() => {
    if (!workspace || !hrScope) return;
    let active = true;
    queueMicrotask(() => { if (active) { setEvents([]); setLeaves([]); setServices([]); setSourceError(""); } });
    const end = addDays(today, 30);
    void Promise.allSettled([loadCalendar({ workspace, hrScope }, today, end), listLeaveRequests(workspace), listServiceEvents(workspace)]).then(([calendar, leave, service]) => {
      if (!active) return;
      if (calendar.status === "fulfilled") setEvents(calendar.value.events);
      if (leave.status === "fulfilled") setLeaves(leave.value);
      if (service.status === "fulfilled") setServices(service.value);
      const unavailable = [calendar.status === "rejected" || (calendar.status === "fulfilled" && Object.keys(calendar.value.errors).length > 0) ? "Calendar" : "", leave.status === "rejected" ? "Leave" : "", service.status === "rejected" ? "Service" : ""].filter(Boolean);
      setSourceError(unavailable.length ? `${unavailable.join(", ")} data unavailable.` : "");
    });
    return () => { active = false; };
  }, [workspace, hrScope, today]);

  const punctualityCoverage = useMemo(() => employeePunctualityCoverage(uploadedFiles, employees), [uploadedFiles, employees]);
  const punctuality = useMemo(() => employeePunctualitySeries(lateRecords, employees, today, punctualityCoverage), [lateRecords, employees, today, punctualityCoverage]);
  const punctualityChange = employeePunctualityChange(punctuality);
  const reducedMotion = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scopedEmployees = employees.filter(person => person.workspace === workspace && person.hrScope === hrScope);
  const birthdays = scopedEmployees.filter(person => person.employmentStatus === "active" && !person.isDeleted && person.birthDate).flatMap(person => { const next = upcomingBirthday(person.birthDate!, today); return next ? [{ person, ...next }] : []; }).sort((a, b) => a.days - b.days);
  const companyEvents = events.filter(event => event.category === "Company Event" && event.endDate >= today).slice(0, 4);
  const activities: Activity[] = [
    ...uploadedFiles.map(item => ({ id: `upload:${item.id}`, title: `Attendance file uploaded: ${item.fileName}`, at: item.uploadedAt })),
    ...scopedEmployees.filter(item => item.createdAt).map(item => ({ id: `employee:${item.id}`, title: `Employee added: ${item.fullName}`, at: item.createdAt })),
    ...leaves.filter(item => item.submittedAt).map(item => ({ id: `leave:${item.id}`, title: `Leave request submitted: ${item.employeeName}`, at: item.submittedAt })),
    ...services.filter(item => item.createdAt).map(item => ({ id: `service:${item.id}`, title: `Service recorded: ${item.serviceRef}`, at: item.createdAt })),
  ].filter(item => Number.isFinite(Date.parse(item.at))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 6);


  return <div className="space-y-5">
    <div className="grid gap-4 xl:grid-cols-2"><div className="min-w-0">{upload}</div><DashboardCard title="Employee Punctuality" description="Employees with Late Records | Last 3 completed months" icon={<Users size={17} />}>
      <div className="mb-2 flex items-baseline justify-between gap-3"><div><strong className="text-xl font-semibold text-slate-900">{punctuality[2]?.count ?? "—"}</strong><span className="ml-2 text-xs text-slate-600">affected employees in {punctuality[2]?.label}</span></div>{punctualityChange !== null && <span className="text-xs font-medium text-slate-700">{punctualityChange === 0 ? "No change from" : `${Math.abs(punctualityChange)}% ${punctualityChange < 0 ? "fewer" : "more"} than`} {punctuality[0]?.label}</span>}</div>
      {punctuality.some(item => item.count !== null) ? <div className="h-56 w-full" role="img" aria-label="Monthly unique employees with Late Records"><ResponsiveContainer width="100%" height="100%"><AreaChart data={punctuality} margin={{ top: 8, right: 8, left: -25, bottom: 0 }}><defs><linearGradient id="punctualityFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--color-brand-600)" stopOpacity={0.23}/><stop offset="100%" stopColor="var(--color-brand-600)" stopOpacity={0}/></linearGradient></defs><CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="3 4"/><XAxis dataKey="label" tick={{ fill: "var(--color-slate-600)", fontSize: 11 }} axisLine={false} tickLine={false}/><YAxis allowDecimals={false} tick={{ fill: "var(--color-slate-600)", fontSize: 11 }} axisLine={false} tickLine={false}/><Tooltip cursor={{ stroke: "var(--color-brand-600)", strokeDasharray: "4 4", strokeWidth: 1 }} isAnimationActive={!reducedMotion} animationDuration={180} wrapperStyle={{ transition: reducedMotion ? "none" : "transform 180ms ease-out" }} contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", color: "var(--color-slate-900)", borderRadius: 8 }} labelStyle={{ color: "var(--color-slate-900)" }} itemStyle={{ color: "var(--color-slate-900)" }} formatter={(value) => [`${value} employees`, "With Late Records"]} labelFormatter={(_, payload) => payload?.[0]?.payload?.month ?? ""}/><Area type="monotone" dataKey="count" connectNulls={false} stroke="var(--color-brand-600)" strokeWidth={2.5} fill="url(#punctualityFill)" activeDot={{ r: 5, fill: "var(--color-brand-600)", stroke: "var(--color-surface)", strokeWidth: 2 }} isAnimationActive={!reducedMotion} animationDuration={700} animationEasing="ease-out"/></AreaChart></ResponsiveContainer></div> : <p className="flex min-h-24 items-center justify-center rounded-lg border border-dashed border-border bg-surface-muted px-4 text-center text-sm text-slate-600">No valid employee-linked Late Records are available for these months.</p>}
      <p className="text-xs text-slate-500">Blank months have no verified Late Record coverage. A decrease means fewer affected employees.</p>
    </DashboardCard></div>

    <div className="grid items-stretch gap-4 xl:grid-cols-2"><div className="flex h-full min-w-0 flex-col gap-4">{attention}<section className={`${card} flex-1`}><h2 className="text-sm font-semibold text-slate-900">HR Overview</h2><div className="mt-3 divide-y divide-slate-100 dark:divide-border">{[
      { id: "birthdays", title: "Upcoming Birthdays", count: birthdays.length, body: <div className="space-y-2">{birthdays.slice(0, 5).map(({ person, date, days }) => <button key={person.id} onClick={() => navigate(`/employees/${person.id}`)} className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-surface-muted"><EmployeeAvatar employeeId={person.id} name={person.fullName} size="sm"/><span className="min-w-0 flex-1 truncate text-sm text-slate-800 ">{person.fullName}</span><span className="text-xs text-slate-600">{shortDate(date)} | {days === 0 ? "Today" : `${days} days`}</span></button>)}{!birthdays.length && <p className="text-xs text-slate-500">No birthdays in the next 30 days.</p>}</div> },
      { id: "events", title: "Company Events", count: companyEvents.length, body: <div className="space-y-2">{companyEvents.map(event => <button key={event.id} onClick={() => navigate("/calendar")} className="block w-full rounded-md px-2 py-1.5 text-left text-sm text-slate-800 hover:bg-surface-muted">{event.title}<span className="block text-xs text-slate-600">{shortDate(event.startDate)} | {event.allDay ? "All day" : formatCalendarTime(event.startTime)}</span></button>)}{!companyEvents.length && <p className="text-xs text-slate-500">No upcoming company events.</p>}</div> },
      { id: "actions", title: "Quick Actions", count: null, body: <div className="grid grid-cols-2 gap-2">{[["Add Employee", "/employees"], ["Record Leave", "/leave"], ["Add Exemption", "/exemptions"], ["Schedule Event", "/calendar"]].map(([label, route]) => <button key={label} onClick={() => navigate(route)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50 dark:border-border  dark:hover:bg-surface-muted">{label}</button>)}<button onClick={onExport} className="col-span-2 rounded-lg border border-slate-200 px-2 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50 dark:border-border  dark:hover:bg-surface-muted">Export Reports</button></div> },
    ].map(panel => <div key={panel.id}><button type="button" aria-expanded={openPanel === panel.id} onClick={() => setOpenPanel(current => current === panel.id ? "" : panel.id)} className="flex w-full items-center justify-between rounded-md px-2 py-3 text-left text-sm font-medium text-slate-800 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-500"><span>{panel.title}{panel.count !== null && <span className="ml-2 rounded-full bg-surface-muted px-1.5 py-0.5 text-xs text-slate-800">{panel.count}</span>}</span><ChevronDown size={14} className={`text-slate-600 transition-transform duration-200 ${openPanel === panel.id ? "rotate-180" : ""}`}/></button><div className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${openPanel === panel.id ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}><div className="overflow-hidden"><div className="px-2 pb-3">{panel.body}</div></div></div></div>)}</div></section></div><PersonalTasks key={`${user?.id ?? ""}:${workspace ?? ""}`} accountId={user?.id ?? ""} workspace={workspace ?? ""} today={today}/></div>

    <section className={card}><div className="flex items-center gap-2"><Clock3 size={15} className="text-brand-700"/><h2 className="text-sm font-semibold text-slate-900">Recent Activity</h2></div>{sourceError && <p role="status" className="mt-2 text-xs text-slate-500">{sourceError}</p>}<ul className="mt-3 divide-y divide-slate-100 dark:divide-border">{activities.map(item => <li key={item.id} className="flex items-center gap-3 py-2.5 text-xs"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-surface-muted">{item.id.startsWith("employee:") ? <UserPlus size={13}/> : item.id.startsWith("service:") ? <BriefcaseBusiness size={13}/> : item.id.startsWith("leave:") ? <Clock3 size={13}/> : <FileSpreadsheet size={13}/>}</span><span className="min-w-0 flex-1 text-slate-800">{item.title}</span><time className="shrink-0 text-slate-600" dateTime={item.at}>{timestamp(item.at)}</time></li>)}</ul>{!activities.length && <p className="py-4 text-xs text-slate-500">No recent activity is available.</p>}</section>
  </div>;
}
