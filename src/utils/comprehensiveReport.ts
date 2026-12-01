import ExcelJS from "exceljs";
import { listEmployees } from "../services/employeeService";
import type { Exemption } from "../context/AttendanceContext";
import { listLeaveHistoryRequests, listLeaveRequests, listEmployeeLeaveAdjustments, listEmployeeVLEntitlements } from "../services/leaveService";
import { leaveBucketTotals, canonicalLeaveDurationMinutes, formatLeaveNormalizedUnits } from "./leaveRules";
import { dbTimestampToManilaInput, listServiceEvents } from "../services/serviceService";
import { aggregateServiceAnalytics } from "./serviceAnalytics";
import { matchServiceProvince, provinceBoundaryName } from "./serviceProvince";
import { listPaidRestRecords } from "../services/paidRestService";
import { listSuspensions } from "../services/suspensionService";
import { offenseLabel, suspensionStatus } from "./suspensionModel";
import { listDateExemptionRules, loadStagedHalfDays } from "../services/attendanceService";
import { matchesDateScope } from "./attendanceForms";
import provincesJson from "../assets/philippines-provinces.geojson?raw";

async function suspensionRowsWhenAvailable() {
  try { return await listSuspensions(); }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/suspensions.*(?:does not exist|not found)|(?:does not exist|not found).*suspensions|schema cache.*suspensions/i.test(message)) return null;
    throw error;
  }
}

type Cell = string | number | Date | null;
const excelDateValue = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0), Number(match[6] ?? 0))) : value;
};
const excelTimeValue = (value: string) => {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(value);
  return match ? (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0)) / 86400 : value;
};
type ReportInput = {
  workspace: "APP" | "WAIS";
  role: "HR" | "Admin" | null;
  exemptions: Exemption[];
  month: string;
  day: string;
  scopeLabel: string;
};

const statusName = (status: string) => status === "in_service" ? "In Service" : status === "revoked" ? "Cancelled" : status[0]?.toUpperCase() + status.slice(1);
const unitsText = (units: number) => units === 0 ? "0 days" : formatLeaveNormalizedUnits(units);
const localServiceDate = (value: string) => dbTimestampToManilaInput(value).slice(0, 10);
export const compositeReportSheetNames = ["Leave Report", "Service Report"] as const;
const reportBlue = "FF163B70";
const tableBlue = "FF2455A4";
const reportBorder = { style: "thin" as const, color: { argb: "FFE5E7EB" } };
const reportFill = (cell: ExcelJS.Cell, color: string) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: color } }; };

function addCompositeSheet(workbook: ExcelJS.Workbook, name: string, subtitle: string) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 3, showGridLines: false }] });
  sheet.columns = Array.from({ length: 14 }, (_, index) => ({ width: index === 0 ? 30 : 18 }));
  sheet.mergeCells(1, 1, 1, 14);
  sheet.getCell(1, 1).value = "WATTS APP HR ATTENDANCE REPORT";
  sheet.getCell(1, 1).font = { name: "Arial", size: 16, bold: true, color: { argb: "FF111827" } };
  sheet.getCell(1, 1).alignment = { horizontal: "center", vertical: "middle" };
  reportFill(sheet.getCell(1, 1), "FFF8FBFF");
  sheet.mergeCells(2, 1, 2, 14);
  sheet.getCell(2, 1).value = name.toUpperCase();
  sheet.getCell(2, 1).font = { name: "Arial", size: 12, bold: true, color: { argb: reportBlue } };
  sheet.getCell(2, 1).alignment = { horizontal: "center", vertical: "middle" };
  reportFill(sheet.getCell(2, 1), "FFF8FBFF");
  sheet.mergeCells(3, 1, 3, 14);
  sheet.getCell(3, 1).value = `Report Scope: ${subtitle}  |  Generated: ${new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" })}`;
  sheet.getCell(3, 1).font = { name: "Arial", size: 9, color: { argb: "FF334155" } };
  sheet.getCell(3, 1).alignment = { horizontal: "center", vertical: "middle" };
  reportFill(sheet.getCell(3, 1), "FFF8FBFF");
  sheet.getRow(1).height = 24;
  sheet.getRow(2).height = 20;
  sheet.getRow(3).height = 20;
  sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  return sheet;
}

function sectionTitle(sheet: ExcelJS.Worksheet, row: number, title: string, columnCount = 14) {
  sheet.mergeCells(row, 1, row, columnCount);
  const cell = sheet.getCell(row, 1);
  cell.value = title.toUpperCase();
  cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
  cell.alignment = { vertical: "middle" };
  reportFill(cell, reportBlue);
  sheet.getRow(row).height = 22;
}

function appendSection(sheet: ExcelJS.Worksheet, startRow: number, title: string, headers: string[], rows: Cell[][], counters: Array<[string, string | number]> = [], columnCount = 14) {
  let row = startRow;
  const usedColumns = Math.min(columnCount, Math.max(headers.length, counters.length, 2));
  sectionTitle(sheet, row++, title, usedColumns);
  if (counters.length) {
    const width = usedColumns / counters.length;
    counters.forEach(([label, value], index) => {
      const first = Math.floor(index * width) + 1;
      const last = index === counters.length - 1 ? usedColumns : Math.floor((index + 1) * width);
      if (last > first) sheet.mergeCells(row, first, row, last);
      const cell = sheet.getCell(row, first);
      cell.value = `${label}  ${value}`;
      cell.font = { name: "Arial", size: 10, bold: true, color: { argb: reportBlue } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      reportFill(cell, "FFEAF3FF");
      cell.border = { top: reportBorder, bottom: reportBorder, left: reportBorder, right: reportBorder };
    });
    sheet.getRow(row++).height = 25;
  }
  if (headers.length) {
    headers.forEach((header, index) => {
      const cell = sheet.getCell(row, index + 1);
      cell.value = header;
      cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { vertical: "middle", wrapText: true };
      reportFill(cell, tableBlue);
      cell.border = { top: reportBorder, bottom: reportBorder, left: reportBorder, right: reportBorder };
      sheet.getColumn(index + 1).width = Math.min(38, Math.max(sheet.getColumn(index + 1).width ?? 14, header.length + 3));
    });
    sheet.getRow(row++).height = 28;
    if (!rows.length) rows = [["No records in this scope"]];
    rows.forEach((values, index) => {
      values.forEach((value, column) => {
        const header = (headers[column] ?? "").toLowerCase();
        const excelValue = value instanceof Date ? value : typeof value === "string" && /date|start|end/.test(header) ? excelDateValue(/service start|service end/.test(header) ? dbTimestampToManilaInput(value) : value) : value;
        const cell = sheet.getCell(row, column + 1);
        cell.value = typeof excelValue === "string" && /time/.test(header) ? excelTimeValue(excelValue) : excelValue;
        if (cell.value instanceof Date) cell.numFmt = /submitted|reviewed|service start|service end|created date/.test(header) ? "mmm d, yyyy h:mm AM/PM" : "mmm d, yyyy";
        else if (typeof cell.value === "number" && /time/.test(header)) cell.numFmt = "h:mm AM/PM";
        cell.font = { name: "Arial", size: 10, color: { argb: "FF1F2937" } };
        cell.alignment = { ...(typeof cell.value === "number" ? { horizontal: "center" as const } : {}), vertical: "top", wrapText: true };
        cell.border = { top: reportBorder, bottom: reportBorder, left: reportBorder, right: reportBorder };
        if (index % 2) reportFill(cell, "FFF1F5FA");
        if (typeof value === "string") sheet.getColumn(column + 1).width = Math.min(42, Math.max(sheet.getColumn(column + 1).width ?? 14, value.length + 2));
      });
      row++;
    });
  }
  return row + 2;
}

export async function appendComprehensiveReport(workbook: ExcelJS.Workbook, input: ReportInput) {
  const { workspace, role, exemptions, month, day, scopeLabel } = input;
  const scope = `${workspace} / ${workspace === "APP" ? "ITC" : "MAIN"} | ${scopeLabel}`;
  const inScope = (date: string) => matchesDateScope(date, month, day);
  const balanceYear = Number((day !== "all" ? day : month !== "all" ? month : String(new Date().getFullYear())).slice(0, 4));
  const [employees, history, activeLeave, adjustments, vlEntitlements, services, paidRest, halfDays, dateRules, suspensions] = await Promise.all([
    listEmployees(workspace === "APP" ? "ITC" : "MAIN"),
    listLeaveHistoryRequests(workspace), listLeaveRequests(workspace), listEmployeeLeaveAdjustments(workspace),
    listEmployeeVLEntitlements(workspace), listServiceEvents(workspace), listPaidRestRecords(workspace),
    loadStagedHalfDays(workspace), listDateExemptionRules(workspace), role === "HR" ? suspensionRowsWhenAvailable() : Promise.resolve(null),
  ]);
  // Existing list services do not paginate; fail visibly instead of issuing an incomplete report.
  if ([employees, history, activeLeave, adjustments, vlEntitlements, paidRest, halfDays, dateRules].some(items => items.length >= 1000)) {
    throw new Error("Report exceeds the current 1,000-row query limit. Export cancelled to avoid an incomplete workbook.");
  }
  const employeeById = new Map(employees.map(employee => [employee.id, employee]));
  const name = (id: string) => employeeById.get(id)?.fullName ?? "Employee unavailable";
  const periodLeave = history.filter(item => inScope(item.leaveDate));
  const periodServices = services.filter(item => inScope(localServiceDate(item.serviceStart)));
  const periodPaidRest = paidRest.filter(item => inScope(item.restDate));
  const periodHalfDays = halfDays.filter(item => inScope(item.workDate));
  const periodRules = dateRules.filter(item => inScope(item.exemptionDate));
  const analytics = aggregateServiceAnalytics(periodServices);
  const provinceNames = [...new Set((JSON.parse(provincesJson) as { features: Array<{ properties: { name: string } }> }).features.map(item => provinceBoundaryName(item.properties.name)))];
  const provinceRows = new Map<string, { completed: number; clients: Set<string> }>();
  let unmapped = 0;
  periodServices.filter(item => item.status === "completed").forEach(item => {
    const province = matchServiceProvince(item.location, provinceNames);
    if (!province) { unmapped++; return; }
    const row = provinceRows.get(province) ?? { completed: 0, clients: new Set<string>() };
    row.completed++;
    if (item.client.trim()) row.clients.add(item.client.trim().toLowerCase());
    provinceRows.set(province, row);
  });
  const balanceTotals = employees.filter(employee => !employee.isDeleted).map(employee => {
    const own = activeLeave.filter(item => item.employeeId === employee.id);
    const adjustment = adjustments.find(item => item.employeeId === employee.id && item.leaveYear === balanceYear)?.adjustmentMinutes ?? 0;
    const entitlement = vlEntitlements.find(item => item.employeeId === employee.id && item.leaveYear === balanceYear)?.entitlementUnits ?? null;
    const sil = leaveBucketTotals(own, balanceYear, "SIL", adjustment, null);
    const vl = leaveBucketTotals(own, balanceYear, "VL", 0, entitlement);
    return { employee, sil, vl, entitlement };
  });
  const balanceRows = balanceTotals.map(({ employee, sil, vl, entitlement }) => [employee.fullName, workspace, balanceYear, unitsText(sil.approvedUnits), unitsText(sil.pendingUnits), formatLeaveNormalizedUnits(sil.remainingUnits), formatLeaveNormalizedUnits(sil.availableUnits), entitlement === null ? "Not entitled" : unitsText(entitlement), entitlement === null ? "Not entitled" : unitsText(vl.approvedUnits), entitlement === null ? "Not entitled" : unitsText(vl.pendingUnits), entitlement === null ? "Not entitled" : formatLeaveNormalizedUnits(vl.remainingUnits), entitlement === null ? "Not entitled" : formatLeaveNormalizedUnits(vl.availableUnits)] as Cell[]);
  const absenceSheet = workbook.getWorksheet("Absence & Undertime");
  if (!absenceSheet) throw new Error("The original Absence & Undertime report sheet is missing.");
  let absenceRow = (absenceSheet.lastRow?.number ?? 1) + 2;
  const halfdayRows = periodHalfDays.map(item => [item.employeeName, item.workDate, item.absentPeriod, item.scheduledStart, item.scheduledEnd, item.reason, item.sourceFileName ?? item.sourceType, item.paidRestId ? "Yes" : "No"] as Cell[]);
  absenceRow = appendSection(absenceSheet, absenceRow, "Half-Day Summary", [], [], [["Half-Day Records", halfdayRows.length], ["Paid Rest", halfdayRows.filter(row => row[7] === "Yes").length]], 11);
  absenceRow = appendSection(absenceSheet, absenceRow, "Half-Day Records", ["Employee", "Date", "Absent Period", "Scheduled Start", "Scheduled End", "Reason", "Source", "Paid Rest"], halfdayRows, [], 11);
  const additionalExemptions = exemptions.filter(item => item.time || item.approvalStatus === "pending" || item.approvalStatus === "declined" || item.informed?.length || item.reviewedBy || item.reviewRemarks);
  const exemptionRows = additionalExemptions.map(item => [item.name, item.date, item.time ?? "", item.reason, statusName(item.approvalStatus ?? "approved"), item.informed?.join(", ") ?? "", item.reviewedBy ?? "", item.reviewedAt ?? "", item.reviewRemarks ?? ""] as Cell[]);
  absenceRow = appendSection(absenceSheet, absenceRow, "Exemption Summary", [], [], [["Individual exemptions", exemptions.length], ["Additional detail records", exemptionRows.length], ["Date-based rules", periodRules.length]], 11);
  absenceRow = appendSection(absenceSheet, absenceRow, "Exemption Records — Additional Details", ["Employee", "Date", "Late Time", "Reason", "Status", "Informed", "Reviewed By", "Reviewed At", "Review Remarks"], exemptionRows, [], 11);
  const ruleRows = periodRules.map(item => [item.exemptionDate, item.startTime ?? "", item.endTime ?? "", item.reason, item.isActive ? "Active" : "Disabled", item.createdAt, exemptions.filter(exemption => exemption.dateRuleId === item.id).length] as Cell[]);
  appendSection(absenceSheet, absenceRow, "Date-based Exemption Rules", ["Date", "Start Time", "End Time", "Reason", "Status", "Created Date", "Matched Late Records"], ruleRows, [["Rules", ruleRows.length], ["Active", periodRules.filter(item => item.isActive).length], ["Disabled", periodRules.filter(item => !item.isActive).length]], 11);

  const leaveSheet = addCompositeSheet(workbook, compositeReportSheetNames[0], scope);
  const leaveRow = appendSection(leaveSheet, 5, `Employee Leave Balances — ${balanceYear} Annual Balances`, ["Employee Name", "Workspace", "Year", "SIL Used", "SIL Pending", "SIL Remaining", "SIL Available after Pending", "VL Entitlement", "VL Used", "VL Pending", "VL Remaining", "VL Available after Pending"], balanceRows, [["Employees", balanceRows.length], ["Balance year", balanceYear]]);
  const leaveHistoryRows = periodLeave.map(item => [item.employeeName, item.workspace, item.leaveType, item.leaveDate, item.startTime, item.endTime, canonicalLeaveDurationMinutes(item.leaveDate, item.startTime, item.endTime, item.durationMinutes), item.reason, item.informedParties.join(", "), item.isDeleted && item.deletedReason !== "leave_request_cancelled" ? `Removed (${statusName(item.status)})` : statusName(item.status), item.submittedAt, item.reviewedAt, item.attendanceClassification, item.reviewRemarks] as Cell[]);
  appendSection(leaveSheet, leaveRow, `Leave History — ${scopeLabel} Report Period`, ["Employee Name", "Workspace", "Leave Type", "Leave Date", "Start Time", "End Time", "Chargeable Minutes", "Reason", "Who Was Informed", "Decision", "Submitted Date", "Reviewed Date", "Attendance Classification", "Review Remarks"], leaveHistoryRows, [["Records", periodLeave.length], ...["pending", "approved", "rejected", "cancelled"].map(status => [statusName(status), periodLeave.filter(item => item.status === status).length] as [string, number])]);
  const serviceSheet = addCompositeSheet(workbook, compositeReportSheetNames[1], scope);
  const serviceCounters: Array<[string, string | number]> = [["Total Services", analytics.total], ["Completed", analytics.completed], ["In Service", analytics.active], ["Cancelled", analytics.cancelled]];
  let serviceRow = appendSection(serviceSheet, 5, "Service Summary Counters", [], [], serviceCounters);
  serviceRow = appendSection(serviceSheet, serviceRow, "Most Active Service Employees", ["Rank", "Employee", "Completed Services"], analytics.employees.map((item, index) => [index + 1, name(item.key), item.count] as Cell[]));
  serviceRow = appendSection(serviceSheet, serviceRow, "Most Serviced Clients", ["Rank", "Client", "Completed Services"], analytics.clients.map((item, index) => [index + 1, item.label, item.count] as Cell[]));
  const provinceRanks = [...provinceRows].sort((a, b) => b[1].completed - a[1].completed).map(([province, value], index) => [index + 1, province, value.completed, value.clients.size] as Cell[]);
  provinceRanks.push(["", "Unmapped", unmapped, ""]);
  serviceRow = appendSection(serviceSheet, serviceRow, "Service Distribution by Province", ["Rank", "Province", "Completed Services", "Unique Clients"], provinceRanks);
  const serviceRows = periodServices.map(item => [item.serviceRef, item.employeeIds.map(name).join(", "), item.client, item.location, item.purpose, item.serviceStart, item.serviceEnd ?? "", statusName(item.status), item.requestedBy, item.authorizedBy, item.approvedBy, item.remarks] as Cell[]);
  serviceRow = appendSection(serviceSheet, serviceRow, "Service History", ["Service Reference", "Assigned Employees", "Client", "Location", "Service Type", "Service Start", "Service End", "Status", "Requested By", "Authorized By", "Approved By", "Remarks"], serviceRows, serviceCounters);
  const serviceById = new Map(services.map(item => [item.id, item]));
  const paidRestRows = periodPaidRest.map(item => {
    const start = item.restStart.split(":").map(Number), end = item.restEnd.split(":").map(Number);
    return [serviceById.get(item.serviceEventId)?.serviceRef ?? "Service unavailable", name(item.employeeId), workspace, serviceById.get(item.serviceEventId)?.client ?? "", item.restDate, item.restStart, item.restEnd, (end[0] * 60 + end[1]) - (start[0] * 60 + start[1]), item.remarks, statusName(item.status)];
  });
  serviceRow = appendSection(serviceSheet, serviceRow, "Paid Rest Summary", [], [], [["Records", paidRestRows.length], ["Active", periodPaidRest.filter(item => item.status === "active").length], ["Cancelled", periodPaidRest.filter(item => item.status === "revoked").length]]);
  serviceRow = appendSection(serviceSheet, serviceRow, "Paid Rest Records", ["Service Reference", "Employee Name", "Workspace", "Client", "Rest Date", "Rest Start", "Rest End", "Duration Minutes", "Remarks", "Status"], paidRestRows);
  if (role === "HR" && suspensions) {
    const scoped = suspensions.filter(record => record.workspace === workspace && record.dates.some(date => inScope(date.date)));
    const rows = scoped.map(record => { const person = employeeById.get(record.employeeId); const dates = record.dates.filter(date => date.state === "effective").map(date => date.date).sort(); return [name(record.employeeId), person?.employer ?? workspace, person?.department ?? "", dates.join(", "), offenseLabel(record.offenseNumber), dates.length, suspensionStatus(dates, !dates.length && !!record.cancelledAt), record.memoReference, record.authorizedBy, record.approvedBy] as Cell[]; });
    appendSection(serviceSheet, serviceRow, "Suspension Records — HR Only", ["Employee", "Company", "Department", "Suspension Dates", "Offense", "Duration (Days)", "Status", "Memo Reference No.", "Authorized By", "Approved By"], rows, [["Records", rows.length]]);
  }
}
