import { supabase } from "../lib/supabase";
import { loadStagedHalfDays } from "./attendanceService";
import { listServiceEvents } from "./serviceService";
import { listPaidRestRecords } from "./paidRestService";
import type { Employee, Workspace } from "./employeeService";

export type EmployeeAttendanceEntry = { id: string; date: string; type: string; time: string; duration: string; status: string; details: string };
const value = (row: Record<string, unknown>, key: string) => row[key] == null ? "" : String(row[key]);

/** Read-only, employee-ID scoped profile history. Rows without a verified employee ID are not attributed. */
export async function loadEmployeeAttendanceProfile(employee: Employee): Promise<EmployeeAttendanceEntry[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const workspace: Workspace = employee.workspace;
  const sources = [
    { table: "late_records", type: "Late", time: "time_in", duration: "minutes_late" },
    { table: "absences", type: "Absence", time: "", duration: "" },
    { table: "generated_undertimes", type: "Undertime", time: "time_in", duration: "minutes_undertime" },
    { table: "manual_undertimes", type: "Undertime", time: "", duration: "undertime_hours" },
    { table: "exemptions", type: "Exemption", time: "late_time", duration: "minutes_late" },
  ] as const;
  const [records, halfDays, services, rests] = await Promise.all([
    Promise.all(sources.map(async (source) => {
      const { data, error } = await supabase!.from(source.table).select("*").eq("workspace", workspace).eq("employee_id", employee.id).eq("is_deleted", false);
      if (error) throw error;
      return (data ?? []).map((raw) => {
        const row = raw as Record<string, unknown>;
        const amount = source.duration ? value(row, source.duration) : "";
        return { id: source.table + "-" + value(row,"id"), date: value(row,"work_date") || value(row,"date"), type: source.type, time: source.time ? value(row,source.time) : "", duration: amount ? amount + (source.duration === "undertime_hours" ? "" : " min") : "", status: value(row,"approval_status") || "Recorded", details: value(row,"reason") };
      });
    })),
    loadStagedHalfDays(workspace),
    listServiceEvents(workspace),
    listPaidRestRecords(workspace),
  ]);
  return [
    ...records.flat(),
    ...halfDays.filter((r) => r.employeeId === employee.id).map((r) => ({ id:"half-"+r.id, date:r.workDate, type:"Half-Day", time:r.sourceTimeIn ?? "", duration:r.absentPeriod, status:r.paidRestId ? "Paid Rest" : "Recorded", details:r.reason })),
    ...services.filter((r) => r.employeeIds.includes(employee.id)).map((r) => ({ id:"service-"+r.id, date:r.serviceStart.slice(0,10), type:"Service History", time:"", duration:"", status:r.status, details:r.serviceRef + " - " + r.client })),
    ...rests.filter((r) => r.employeeId === employee.id && r.status === "active").map((r) => ({ id:"rest-"+r.id, date:r.restDate, type:"Paid Rest", time:r.restStart + " to " + r.restEnd, duration:"", status:r.afternoonReviewRequired ? "HR review" : "Approved", details:r.remarks })),
  ].sort((a,b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}
