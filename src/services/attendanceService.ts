import { supabase } from "../lib/supabase";
import { formatOptionalReportedTime } from "../utils/exemptionForms";
import { formatTime12Hour, sortUploadedAttendanceFiles } from "../utils/attendanceForms";
import type {
  AbsentRecord,
  Exemption,
  ExemptionPicture,
  GeneratedHalfDay,
  GeneratedUndertime,
  LateRecord,
  UndertimeRecord,
  UploadedAttendanceFile,
} from "../context/AttendanceContext";
import {
  activeMainAttendanceRecordIds,
  type MainDailyAttendance,
  type MainAttendanceSourceLink,
} from "../utils/mainAttendance";

type Workspace = "APP" | "WAIS";

export type DateExemptionRule = {
  id: string;
  workspace: Workspace;
  exemptionDate: string;
  startTime?: string;
  endTime?: string;
  reason: string;
  createdAt: string;
  isActive: boolean;
};

const ATTENDANCE_STORAGE_BUCKET = "attendance-files";
const EXEMPTION_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

function rowId(value: unknown) {
  return String(value ?? "");
}

function normalizeTextList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  }
  if (typeof value !== "string" || !value.trim()) return [];
  const trimmed = value.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return normalizeTextList(parsed);
    } catch {
      // Fall through to the legacy text representation.
    }
  }
  const unwrapped = trimmed.startsWith("{") && trimmed.endsWith("}") ? trimmed.slice(1, -1) : trimmed;
  return unwrapped.split(",").map((item) => item.trim().replace(/^"|"$/g, "")).filter(Boolean);
}

function toDisplayDate(value: string) {
  if (!value) return new Date().toLocaleDateString("en-US");
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-US");
}

function toDbDate(value: string) {
  const date = new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function getMonthRange(monthKey: string) {
  const [yearValue, monthValue] = monthKey.split("-");
  const year = Number(yearValue);
  const month = Number(monthValue);

  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const nextMonthDate = new Date(year, month, 1);
  const end = `${nextMonthDate.getFullYear()}-${String(
    nextMonthDate.getMonth() + 1
  ).padStart(2, "0")}-01`;

  return { start, end };
}

function sortByDateTime<T extends { date: string; timeIn?: string }>(items: T[]) {
  return [...items].sort((a, b) => {
    const aTime = new Date(`${a.date} ${a.timeIn ?? ""}`).getTime();
    const bTime = new Date(`${b.date} ${b.timeIn ?? ""}`).getTime();
    return bTime - aTime;
  });
}

// ---------------------------------------------------------------------------
// Recycle-bin helpers
// ---------------------------------------------------------------------------

export function createDeleteBatchId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // RFC4122-ish fallback, fine for batch grouping
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (token) => {
    const value = Math.floor(Math.random() * 16);
    return (token === "x" ? value : (value & 0x3) | 0x8).toString(16);
  });
}

/**
 * Format any error thrown by Supabase (PostgrestError, AuthError, Storage
 * error) or by JavaScript into a single readable string. Supabase errors
 * are plain objects so `error instanceof Error` is `false`, which causes
 * naive catch blocks to drop the real message.
 *
 * Detects the "column does not exist" case (Postgres SQLSTATE 42703 /
 * PostgREST PGRST204) and tells the user that migration 003 still needs
 * to be applied.
 */
export function describeSupabaseError(error: unknown): string {
  if (!error) return "Unknown error.";

  if (typeof error === "string") return error;

  if (error instanceof Error && error.message) return error.message;

  if (typeof error === "object") {
    const e = error as {
      message?: string;
      code?: string;
      details?: string;
      hint?: string;
      status?: number;
      error?: string;
    };

    const looksLikeMissingColumn =
      e.code === "42703" ||
      e.code === "PGRST204" ||
      /column .* does not exist/i.test(e.message ?? "") ||
      /column .* does not exist/i.test(e.details ?? "");

    if (looksLikeMissingColumn) {
      return `Database schema is missing required columns (${
        e.message ?? "column does not exist"
      }). Run supabase/migrations/003_attendance_soft_delete.sql and 004_recycle_bin_soft_hide.sql in the Supabase SQL editor, then refresh.`;
    }

    const pieces = [
      e.message ?? e.error,
      e.code ? `code: ${e.code}` : null,
      e.details ? `details: ${e.details}` : null,
      e.hint ? `hint: ${e.hint}` : null,
    ].filter(Boolean);

    if (pieces.length > 0) return pieces.join(" — ");
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

async function getCurrentUserId(): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

type SoftDeleteMeta = {
  batchId?: string;
  reason?: string;
};

function buildSoftDeletePatch(
  meta: SoftDeleteMeta,
  deletedBy: string | null
): Record<string, unknown> {
  return {
    is_deleted: true,
    deleted_at: new Date().toISOString(),
    deleted_by: deletedBy,
    deleted_batch_id: meta.batchId ?? null,
    deleted_reason: meta.reason ?? null,
    restored_at: null,
    restored_by: null,
    // a freshly-deleted record is always visible in the Recycle Bin
    removed_from_recycle_bin: false,
    removed_from_recycle_bin_at: null,
    removed_from_recycle_bin_by: null,
  };
}

function buildRestorePatch(restoredBy: string | null): Record<string, unknown> {
  return {
    is_deleted: false,
    deleted_at: null,
    deleted_by: null,
    deleted_batch_id: null,
    deleted_reason: null,
    restored_at: new Date().toISOString(),
    restored_by: restoredBy,
    // restoring also un-hides — defensive in case the row was hidden
    removed_from_recycle_bin: false,
    removed_from_recycle_bin_at: null,
    removed_from_recycle_bin_by: null,
  };
}

function buildRemoveFromRecycleBinPatch(
  removedBy: string | null
): Record<string, unknown> {
  return {
    removed_from_recycle_bin: true,
    removed_from_recycle_bin_at: new Date().toISOString(),
    removed_from_recycle_bin_by: removedBy,
  };
}

// ---------------------------------------------------------------------------
// Active data loader
// ---------------------------------------------------------------------------

export async function loadAttendanceData(workspace: Workspace) {
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const [
    uploadedFilesResult,
    lateRecordsResult,
    generatedUndertimesResult,
    generatedHalfDaysResult,
    exemptionsResult,
    absencesResult,
    manualUndertimesResult,
    memoReadsResult,
  ] = await Promise.all([
    supabase
      .from("uploaded_files")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", false),
    supabase
      .from("late_records")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", false),
    supabase
      .from("generated_undertimes")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", false),
    supabase
      .from("half_day_records")
      .select("source_generated_undertime_id")
      .eq("workspace", workspace)
      .eq("source_type", "attendance_upload")
      .eq("is_deleted", false),
    supabase
      .from("exemptions")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", false),
    supabase
      .from("absences")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", false),
    supabase
      .from("manual_undertimes")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", false),
    supabase
      .from("memo_reads")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", false),
  ]);

  if (uploadedFilesResult.error) throw uploadedFilesResult.error;
  if (lateRecordsResult.error) throw lateRecordsResult.error;
  if (generatedUndertimesResult.error) throw generatedUndertimesResult.error;
  if (generatedHalfDaysResult.error) throw generatedHalfDaysResult.error;
  if (exemptionsResult.error) throw exemptionsResult.error;
  if (absencesResult.error) throw absencesResult.error;
  if (manualUndertimesResult.error) throw manualUndertimesResult.error;
  if (memoReadsResult.error) throw memoReadsResult.error;

  const fileMap = new Map<string, UploadedAttendanceFile>();

  (uploadedFilesResult.data ?? []).forEach((file) => {
    const id = rowId(file.id);

    fileMap.set(id, {
      id,
      fileName: file.file_name ?? file.filename ?? file.name ?? "Uploaded File",
      uploadedAt: file.uploaded_at ?? file.created_at ?? new Date().toISOString(),
      lateRecords: [],
      generatedUndertimes: [],
    });
  });

  (lateRecordsResult.data ?? []).forEach((record) => {
    const sourceFileId = rowId(record.source_file_id);

    const mappedRecord: LateRecord = {
      id: rowId(record.id),
      employeeId: record.employee_id == null ? undefined : String(record.employee_id),
      name: record.employee_name,
      date: toDisplayDate(record.work_date),
      timeIn: record.time_in ?? "",
      minutesLate: record.minutes_late ?? 0,
      secondsLate: record.seconds_late ?? 0,
      totalSecondsLate: record.total_seconds_late ?? 0,
      sourceFileId,
      sourceFileName: record.source_file_name ?? "",
      workspace: record.workspace ?? undefined,
      isDeleted: record.is_deleted === true,
      workDate: record.work_date ?? undefined,
    };

    const file = fileMap.get(sourceFileId);

    if (file) {
      file.lateRecords.push(mappedRecord);
    }
  });

  const generatedHalfDaySourceIds = new Set((generatedHalfDaysResult.data ?? []).map((record) => rowId(record.source_generated_undertime_id)).filter(Boolean));

  (generatedUndertimesResult.data ?? []).forEach((record) => {
    if (generatedHalfDaySourceIds.has(rowId(record.id))) return;
    const sourceFileId = rowId(record.source_file_id);

    const mappedRecord: GeneratedUndertime = {
      id: rowId(record.id),
      employeeId: record.employee_id == null ? undefined : String(record.employee_id),
      name: record.employee_name,
      date: toDisplayDate(record.work_date),
      timeIn: record.time_in ?? "",
      sourceFileId,
      sourceFileName: record.source_file_name ?? "",
      minutesUndertime: record.minutes_undertime ?? undefined,
      paidRestId: record.paid_rest_id == null ? undefined : String(record.paid_rest_id),
      reason: record.reason ?? undefined,
      informed: normalizeTextList(record.informed_to),
    };

    const file = fileMap.get(sourceFileId);

    if (file) {
      file.generatedUndertimes.push(mappedRecord);
    }
  });

  const uploadedFiles = sortUploadedAttendanceFiles(Array.from(fileMap.values()).map((file) => ({
    ...file,
    attendanceDates: [
      ...file.lateRecords.map((record) => record.date),
      ...file.generatedUndertimes.map((record) => record.date),
    ],
  })))
    .map((file) => ({
      ...file,
      lateRecords: sortByDateTime(file.lateRecords),
      generatedUndertimes: sortByDateTime(file.generatedUndertimes),
    }))

  const exemptions: Exemption[] = (exemptionsResult.data ?? []).map((item) => {
    const linkedLate = (lateRecordsResult.data ?? []).find((late) => rowId(late.id) === rowId(item.late_record_id));
    return ({
    id: rowId(item.id),
    employeeId: item.employee_id == null ? undefined : String(item.employee_id),
    name: item.employee_name,
    date: toDisplayDate(item.work_date),
    reason: item.reason,
    minutesLate: linkedLate?.minutes_late ?? item.minutes_late ?? undefined,
    lateTime: linkedLate?.time_in ?? undefined,
    time: formatOptionalReportedTime(item.reported_time),
    informed: normalizeTextList(item.informed_parties),
    approvalStatus: item.approval_status ?? "pending",
    lateRecordId: item.late_record_id == null ? undefined : rowId(item.late_record_id),
    reviewedBy: item.reviewed_by ?? undefined,
    reviewedAt: item.reviewed_at ?? undefined,
    reviewRemarks: item.review_remarks ?? undefined,
    lateRestoredAt: item.late_restored_at ?? undefined,
    lateRestoredBy: item.late_restored_by ?? undefined,
  }); });

  const absences: AbsentRecord[] = (absencesResult.data ?? []).map((item) => ({
    id: rowId(item.id),
    name: item.employee_name,
    date: toDisplayDate(item.work_date),
    reason: item.reason,
    informed: normalizeTextList(item.informed_to),
    sourceType: item.source_type === "system_generated" ? "system_generated" : "manual",
    employeeId: item.employee_id == null ? undefined : String(item.employee_id),
  }));

  const manualUndertimes: UndertimeRecord[] = (
    manualUndertimesResult.data ?? []
  ).map((item) => ({
    id: rowId(item.id),
    employeeId: item.employee_id == null ? undefined : String(item.employee_id),
    name: item.employee_name,
    date: toDisplayDate(item.work_date),
    reason: item.reason,
    undertimeHours: item.undertime_hours,
    sourceLateRecordId: item.source_late_record_id ?? undefined,
    sourceAttendanceRecordId: item.source_attendance_id ?? undefined,
    originalTimeIn: item.original_time_in ?? undefined,
    sourceType: item.source_type ?? undefined,
    isManualOverride: item.is_manual_override ?? false,
    informed: normalizeTextList(item.informed_to),
  }));

  const readMemoEmployeeNames = (memoReadsResult.data ?? []).map(
    (item) => item.employee_name
  );

  return {
    fileName: uploadedFiles[0]?.fileName ?? "",
    uploadedFiles,
    exemptions,
    absences,
    manualUndertimes,
    readMemoEmployeeNames,
  };
}

// ---------------------------------------------------------------------------
// Upload (with optional raw .xlsx Storage backup)
// ---------------------------------------------------------------------------

async function tryUploadOriginalFile(
  workspace: Workspace,
  fileName: string,
  file?: File | null,
  uploadId?: string
): Promise<string | null> {
  if (!supabase || !file) return null;

  try {
    const safeName = fileName.replace(/[^\w.-]+/g, "_");
    // APP retries reuse the same object path. If SQL later fails ambiguously,
    // leave this backup intact for retry or orphan review; never delete a
    // possibly committed historical source file as automatic cleanup.
    const path = `${workspace}/${uploadId ?? Date.now()}-${safeName}`;

    const { error } = await supabase.storage
      .from(ATTENDANCE_STORAGE_BUCKET)
      .upload(path, file, {
        upsert: false,
        contentType:
          file.type ||
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });

    if (error) {
      const message = error.message ?? String(error);
      // A retry may find the backup written by the first attempt. Never replace it.
      if (uploadId && /already exists|duplicate/i.test(message)) return path;
      const bucketMissing =
        /bucket not found/i.test(message) ||
        /the resource was not found/i.test(message);

      if (bucketMissing) {
        // Bucket creation is optional — uploads must succeed without it.
        console.info(
          `Storage bucket "${ATTENDANCE_STORAGE_BUCKET}" not configured; ` +
            `skipping raw .xlsx backup for ${fileName}.`
        );
      } else {
        console.warn(
          `Skipping Supabase Storage backup for ${fileName}: ${message}`
        );
      }
      return null;
    }

    return path;
  } catch (error) {
    console.warn(
      "Supabase Storage backup failed:",
      describeSupabaseError(error)
    );
    return null;
  }
}

export type ItcUploadPunch = { employeeId: string; workDate: string; timeIn: string };

export async function saveUploadedAttendanceFile(
  workspace: Workspace,
  fileName: string,
  lateRecords: LateRecord[],
  generatedUndertimes: GeneratedUndertime[],
  generatedHalfDays: GeneratedHalfDay[],
  originalFile?: File | null,
  itcPunches: ItcUploadPunch[] = [],
  uploadRequestId?: string
) {
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }
  if (workspace === "APP" && !uploadRequestId) {
    throw new Error("An APP upload retry key is required.");
  }

  const storagePath = await tryUploadOriginalFile(
    workspace,
    fileName,
    originalFile ?? null,
    workspace === "APP" ? uploadRequestId : undefined
  );

  if (workspace === "APP") {
    const { data, error } = await supabase.rpc("save_itc_attendance_upload", {
      p_upload_id: uploadRequestId,
      p_file_name: fileName,
      p_storage_path: storagePath,
      p_punches: itcPunches,
      p_lates: lateRecords.map((record) => ({
        employeeId: record.employeeId ?? null, employeeName: record.name,
        workDate: toDbDate(record.date), timeIn: record.timeIn,
        minutesLate: record.minutesLate, secondsLate: record.secondsLate,
        totalSecondsLate: record.totalSecondsLate,
      })),
      p_undertimes: generatedUndertimes.map((record) => ({
        employeeId: record.employeeId ?? null, employeeName: record.name,
        workDate: toDbDate(record.date), timeIn: record.timeIn,
        minutesUndertime: record.minutesUndertime ?? null,
      })),
      p_half_days: generatedHalfDays.map((record) => ({
        employeeName: record.name, workDate: toDbDate(record.date),
        period: record.period, reason: record.reason,
        sourceTimeIn: record.sourceTimeIn,
      })),
    });
    if (error) throw error;
    return rowId(data);
  }

  const insertPayload: Record<string, unknown> = {
    workspace,
    file_name: fileName,
  };
  if (storagePath) {
    insertPayload.storage_path = storagePath;
  }

  const { data: insertedFile, error: fileError } = await supabase
    .from("uploaded_files")
    .insert(insertPayload)
    .select("*")
    .single();

  if (fileError) throw fileError;

  const sourceFileId = rowId(insertedFile.id);

  const lateRows = lateRecords.map((record) => ({
    workspace,
    employee_id: record.employeeId ?? null,
    employee_name: record.name,
    work_date: toDbDate(record.date),
    time_in: record.timeIn,
    minutes_late: record.minutesLate,
    seconds_late: record.secondsLate,
    total_seconds_late: record.totalSecondsLate,
    source_file_id: sourceFileId,
    source_file_name: fileName,
  }));

  const undertimeRows = generatedUndertimes.map((record) => ({
    workspace,
    employee_id: record.employeeId ?? null,
    employee_name: record.name,
    work_date: toDbDate(record.date),
    time_in: record.timeIn,
    source_file_id: sourceFileId,
    source_file_name: fileName,
    minutes_undertime: record.minutesUndertime ?? null,
  }));

  if (lateRows.length > 0) {
    const { error } = await supabase.from("late_records").insert(lateRows);
    if (error) throw error;
  }

  if (undertimeRows.length > 0) {
    const { error } = await supabase
      .from("generated_undertimes")
      .insert(undertimeRows);

    if (error) throw error;
  }

  for (const record of generatedHalfDays) {
    const { error } = await supabase.rpc("create_generated_half_day", {
      p_workspace: workspace,
      p_employee_name: record.name,
      p_date: toDbDate(record.date),
      p_period: record.period,
      p_reason: record.reason,
      p_source_file_name: record.sourceFileName,
      p_source_file_id: sourceFileId,
      p_source_time_in: record.sourceTimeIn,
    });
    if (error) throw error;
  }

  return sourceFileId;
}

// ---------------------------------------------------------------------------
// Soft deletes (the old hard-delete API names are preserved, behaviour swapped)
// ---------------------------------------------------------------------------

export async function deleteUploadedAttendanceFile(
  fileId: string,
  meta: SoftDeleteMeta = {}
) {
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const deletedBy = await getCurrentUserId();
  const batchId = meta.batchId ?? createDeleteBatchId();
  const reason = meta.reason ?? "uploaded_file_deleted";
  const patch = buildSoftDeletePatch({ batchId, reason }, deletedBy);

  const { error: lateError } = await supabase
    .from("late_records")
    .update(patch)
    .eq("source_file_id", fileId)
    .eq("is_deleted", false);

  if (lateError) throw lateError;

  const { error: undertimeError } = await supabase
    .from("generated_undertimes")
    .update(patch)
    .eq("source_file_id", fileId)
    .eq("is_deleted", false);

  if (undertimeError) throw undertimeError;

  const { error } = await supabase
    .from("uploaded_files")
    .update(patch)
    .eq("id", fileId)
    .eq("is_deleted", false);

  if (error) throw error;

  return batchId;
}

export async function saveExemptionRecord(workspace: Workspace, exemption: Exemption) {
  void workspace;
  void exemption;
  throw new Error("Direct exemption inserts are not allowed. Use submitLinkedExemption.");
}

export async function loadCrossWorkspaceExemptionWorkflowData(workspace: Workspace): Promise<{
  lateRecords: LateRecord[];
  exemptions: Exemption[];
}> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const [lateResult, exemptionResult] = await Promise.all([
    supabase.from("late_records").select("id, workspace, employee_id, employee_name, work_date, time_in, minutes_late, seconds_late, total_seconds_late, source_file_id, source_file_name, is_deleted").eq("workspace", workspace).eq("is_deleted", false),
    supabase.from("exemptions").select("id, workspace, employee_id, employee_name, work_date, reason, minutes_late, reported_time, informed_parties, approval_status, late_record_id, reviewed_by, reviewed_at, review_remarks, late_restored_at, late_restored_by, source_type, date_rule_id, is_deleted").eq("workspace", workspace).eq("is_deleted", false),
  ]);
  if (lateResult.error) throw lateResult.error;
  if (exemptionResult.error) throw exemptionResult.error;
  return {
    lateRecords: (lateResult.data ?? []).map((record) => ({
      id: rowId(record.id), employeeId: record.employee_id == null ? undefined : rowId(record.employee_id), name: record.employee_name, date: toDisplayDate(record.work_date), workDate: record.work_date ?? undefined, timeIn: record.time_in ?? "", minutesLate: record.minutes_late ?? 0, secondsLate: record.seconds_late ?? 0, totalSecondsLate: record.total_seconds_late ?? 0, sourceFileId: rowId(record.source_file_id), sourceFileName: record.source_file_name ?? "", sourceType: "excel-upload" as const, workspace: record.workspace as Workspace, isDeleted: record.is_deleted === true,
    })),
    exemptions: (exemptionResult.data ?? []).map((item) => {
      const linkedLate = (lateResult.data ?? []).find((late) => rowId(late.id) === rowId(item.late_record_id));
      return { id: rowId(item.id), employeeId: item.employee_id == null ? undefined : rowId(item.employee_id), name: item.employee_name, date: toDisplayDate(item.work_date), reason: item.reason,
        minutesLate: linkedLate?.minutes_late ?? item.minutes_late ?? undefined, lateTime: linkedLate?.time_in ?? undefined,
        time: formatOptionalReportedTime(item.reported_time), informed: normalizeTextList(item.informed_parties), approvalStatus: item.approval_status ?? "pending",
        lateRecordId: item.late_record_id == null ? undefined : rowId(item.late_record_id), reviewedBy: item.reviewed_by ?? undefined,
        reviewedAt: item.reviewed_at ?? undefined, reviewRemarks: item.review_remarks ?? undefined,
        lateRestoredAt: item.late_restored_at ?? undefined, lateRestoredBy: item.late_restored_by ?? undefined,
        sourceType: item.source_type === "date_rule" ? "date_rule" : "individual", dateRuleId: item.date_rule_id == null ? undefined : rowId(item.date_rule_id) };
    }),
  };
}

/** Staging migration 006 integration points. UI keeps an honest pending state until these RPCs exist. */
export type StagedExemptionId = number;
export type StagedLateRecordId = number;

export async function submitLinkedExemption(input: { employeeId: string; lateRecordId: StagedLateRecordId; reason: string; reportedTime?: string; informedParties: string[] }): Promise<StagedExemptionId> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("submit_exemption", { p_employee_id: input.employeeId, p_late_record_id: input.lateRecordId, p_reason: input.reason, p_reported_time: input.reportedTime || null, p_informed: input.informedParties });
  if (error) throw error;
  return Number(data);
}

export async function reviewStagedExemption(id: StagedExemptionId, status: "approved" | "declined", remarks = "") {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("review_exemption", { p_id: id, p_status: status, p_remarks: remarks || null });
  if (error) {
    console.error("MAIN/ITC exemption review RPC failed:", {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
      id,
      status,
    });
    throw error;
  }
}

export function describeReviewExemptionError(error: unknown): string {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  const code = typeof candidate?.code === "string" ? candidate.code : "";
  const message = typeof candidate?.message === "string" ? candidate.message.toLowerCase() : "";

  if (code === "23514" || message.includes("approval_status") || message.includes("check constraint")) {
    return "Decline is blocked by the current database status rule. The approved decline-status correction must be applied before trying again.";
  }

  if (code === "PGRST202" || code === "42883" || message.includes("could not find the function")) {
    return "The approval service is unavailable or has a different database contract. Ask an administrator to verify the review service deployment.";
  }
  if (message.includes("only admin") || message.includes("permission")) {
    return "This review is restricted to an Admin account.";
  }
  if (message.includes("self-approval")) {
    return "The person who submitted an exemption cannot review it.";
  }
  if (message.includes("linked late") || message.includes("linked late record")) {
    return "This exemption needs an exact linked late record before it can be reviewed.";
  }
  if (message.includes("pending") || message.includes("not found")) {
    return "This exemption is no longer pending. Refresh the page and try again.";
  }
  return "The review could not be saved. Refresh the page; if it continues, ask an administrator to verify the approval service.";
}

export async function createStagedHalfDay(input: { employeeId: string; date: string; period: "morning" | "afternoon"; reason: string }) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("create_half_day", { p_employee_id: input.employeeId, p_date: input.date, p_period: input.period, p_reason: input.reason });
  if (error) throw error;
  return String(data);
}

export type StagedHalfDayRecord = {
  id: string;
  employeeId: string;
  employeeName: string;
  workDate: string;
  absentPeriod: "morning" | "afternoon";
  scheduledStart: string;
  scheduledEnd: string;
  reason: string;
  sourceType: "attendance_upload" | "system_generated" | "manual";
  sourceFileName: string | null;
  sourceTimeIn: string | null;
  sourceGeneratedUndertimeId: string | null;
  paidRestId: string | null;
  canRestoreToUndertime: boolean;
};

export async function restoreApprovedExemptionLate(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("restore_exemption_late", { p_id: Number(id) });
  if (error) throw error;
}

export async function loadStagedHalfDays(workspace: Workspace): Promise<StagedHalfDayRecord[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase
    .from("half_day_records")
    .select("id, employee_id, employee_name, work_date, absent_period, scheduled_start, scheduled_end, reason, source_type, source_file_name, source_time_in, source_generated_undertime_id, paid_rest_id")
    .eq("workspace", workspace)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false });
  if (error) throw error;
  const records = (data ?? []).map((item) => ({
    id: String(item.id),
    employeeId: String(item.employee_id),
    employeeName: String(item.employee_name),
    workDate: String(item.work_date),
    absentPeriod: item.absent_period as "morning" | "afternoon",
    scheduledStart: String(item.scheduled_start),
    scheduledEnd: String(item.scheduled_end),
    reason: String(item.reason),
    sourceType: item.source_type === "attendance_upload" || item.source_type === "system_generated" ? item.source_type : "manual",
    sourceFileName: item.source_file_name == null ? null : String(item.source_file_name),
    sourceTimeIn: item.source_time_in == null ? null : String(item.source_time_in),
    sourceGeneratedUndertimeId: item.source_generated_undertime_id == null ? null : String(item.source_generated_undertime_id),
    paidRestId: item.paid_rest_id == null ? null : String(item.paid_rest_id),
    canRestoreToUndertime: false,
  }));
  const linkedIds = [...new Set(records.filter((record) => record.sourceType === "system_generated" && record.sourceGeneratedUndertimeId).map((record) => record.sourceGeneratedUndertimeId as string))];
  if (workspace !== "APP" || linkedIds.length === 0) return records;
  const { data: sources, error: sourceError } = await supabase
    .from("generated_undertimes")
    .select("id")
    .eq("workspace", "APP")
    .eq("is_deleted", true)
    .eq("deleted_reason", "reclassified_as_half_day")
    .in("id", linkedIds);
  if (sourceError) throw sourceError;
  const availableIds = new Set((sources ?? []).map((row) => String(row.id)));
  return records.map((record) => ({
    ...record,
    canRestoreToUndertime: record.sourceType === "system_generated" && record.sourceGeneratedUndertimeId !== null && availableIds.has(record.sourceGeneratedUndertimeId),
  }));
}

export async function deleteStagedHalfDay(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("delete_half_day", { p_id: id });
  if (error) throw error;
}

export async function saveAbsenceRecord(workspace: Workspace, absence: AbsentRecord) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { data, error } = await supabase.from("absences").insert({
    workspace,
    employee_id: absence.employeeId ?? null,
    employee_name: absence.name,
    work_date: toDbDate(absence.date),
    reason: absence.reason,
    informed_to: absence.informed ?? [],
    source_type: "manual",
  }).select("id").single();

  if (error) throw error;
  return { ...absence, id: rowId(data.id) };
}

export async function loadCrossWorkspaceAbsences(workspace: Workspace): Promise<AbsentRecord[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.from("absences").select("id, employee_id, employee_name, work_date, reason, informed_to, source_type").eq("workspace", workspace).eq("is_deleted", false).order("work_date", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((item) => ({ id: rowId(item.id), employeeId: item.employee_id == null ? undefined : String(item.employee_id), name: item.employee_name, date: toDisplayDate(item.work_date), reason: item.reason, informed: normalizeTextList(item.informed_to), sourceType: item.source_type === "system_generated" ? "system_generated" : "manual" }));
}

export async function loadMainDailyAttendance(): Promise<MainDailyAttendance[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const [dailyResult, filesResult, sourcesResult] = await Promise.all([
    supabase.from("main_daily_attendance").select("*").eq("workspace", "WAIS").eq("is_deleted", false).order("work_date", { ascending: false }),
    supabase.from("uploaded_files").select("id, file_name").eq("workspace", "WAIS").eq("is_deleted", false),
    supabase.from("main_attendance_sources").select("daily_attendance_id, source_file_id"),
  ]);
  if (dailyResult.error) throw dailyResult.error;
  if (filesResult.error) throw filesResult.error;
  if (sourcesResult.error) throw sourcesResult.error;

  const records = (dailyResult.data ?? []).map((row) => ({
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    rawName: row.raw_name,
    deviceNo: row.device_no,
    workDate: row.work_date,
    firstIn: row.first_in,
    biometricFirstIn: row.biometric_first_in ?? row.first_in ?? null,
    checkinSource: row.first_in_source ?? "biometric",
    manualCheckinNote: row.manual_first_in_note ?? null,
    lastOut: row.last_out,
    biometricLastOut: row.biometric_last_out ?? null,
    biometricLastOutAt: row.biometric_last_out_at ?? null,
    effectiveLastOutAt: row.effective_last_out_at ?? null,
    serviceEventId: row.service_event_id == null ? null : String(row.service_event_id),
    checkoutSource: row.checkout_source,
    manualCheckoutNote: row.manual_checkout_note ?? null,
    status: row.status,
    lateMinutes: row.late_minutes ?? 0,
    lateSeconds: row.late_seconds ?? 0,
    halfDay: row.is_half_day === true,
    undertimeMinutes: row.undertime_minutes ?? 0,
    id: String(row.id),
    sourceFileId: row.source_file_id == null ? null : String(row.source_file_id),
    sourceFileName: row.source_file_name ?? null,
  } as MainDailyAttendance & { id: string }));
  const activeSourceFileIds = new Set((filesResult.data ?? []).map((row) => String(row.id)));
  const activeSourceFileNames = new Set(
    (filesResult.data ?? [])
      .map((row) => String((row as { file_name?: string | null }).file_name ?? ""))
      .filter(Boolean),
  );
  const sourceLinks: MainAttendanceSourceLink[] = (sourcesResult.data ?? []).map((row) => ({
    dailyAttendanceId: String(row.daily_attendance_id),
    sourceFileId: String(row.source_file_id),
  }));
  const activeRecordIds = activeMainAttendanceRecordIds(
    records,
    activeSourceFileIds,
    sourceLinks,
    activeSourceFileNames,
  );
  return records.filter((record) => activeRecordIds.has(record.id));
}

export async function loadMainBiometricMappings(): Promise<Record<string, string>> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const [devices, aliases] = await Promise.all([
    supabase.from("main_biometric_mappings").select("device_no, employee_id"),
    supabase.from("main_biometric_aliases").select("normalized_alias, employee_id"),
  ]);
  if (devices.error) throw devices.error;
  if (aliases.error) throw aliases.error;
  return Object.fromEntries([
    ...(devices.data ?? []).map((row) => [String(row.device_no), String(row.employee_id)]),
    ...(aliases.data ?? []).map((row) => [`name:${String(row.normalized_alias)}`, String(row.employee_id)]),
  ]);
}

export async function saveMainBiometricMapping(recordId: string, employeeId: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("map_main_attendance_record", { p_record_id: recordId, p_employee_id: employeeId });
  if (error) throw error;
}

export async function reconcileMainUnmatchedAttendance() {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("reconcile_main_unmatched_attendance");
  if (error) throw error;
  return Number(data ?? 0);
}

export async function reconcileMainActiveUploadRecords() {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("reconcile_main_active_upload_records");
  if (error) throw error;
  return Number(data ?? 0);
}

export async function deleteMainAttendanceUpload(fileId: string, batchId: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("delete_main_attendance_upload", { p_file_id: fileId, p_batch_id: batchId });
  if (error) throw error;
}

export async function saveMainAttendanceImport(fileName: string, records: MainDailyAttendance[], roster: Array<{ id: string; startDate?: string | null }>) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("import_main_attendance", { p_file_name: fileName, p_records: records, p_roster: roster });
  if (error) throw error;
}

export async function saveMainManualCheckout(recordId: string, checkoutTime: string, note?: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("set_main_manual_checkout", { p_record_id: recordId, p_checkout_time: checkoutTime, p_note: note?.trim() || null });
  if (error) throw error;
}

export async function saveManualUndertimeRecord(
  undertime: UndertimeRecord
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  if (!undertime.employeeId) throw new Error("Employee identity is required.");
  const { data, error } = await supabase.rpc("create_manual_undertime", {
    p_employee_id: undertime.employeeId,
    p_work_date: toDbDate(undertime.date),
    p_reason: undertime.reason,
    p_undertime_hours: undertime.undertimeHours,
    p_informed: undertime.informed ?? [],
    p_source_attendance_id: undertime.sourceAttendanceRecordId ?? null,
    p_source_late_record_id: undertime.sourceLateRecordId ? Number(undertime.sourceLateRecordId) : null,
    p_original_time_in: undertime.originalTimeIn ?? null,
    p_source_type: undertime.sourceType ?? "manual-entry",
    p_is_manual_override: undertime.isManualOverride ?? true,
  });

  if (error) throw error;
  return { ...undertime, id: rowId(data) };
}

export async function saveMainManualCheckin(recordId: string, checkinTime: string, note?: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("set_main_manual_checkin", {
    p_record_id: recordId,
    p_checkin_time: checkinTime,
    p_note: note?.trim() || null,
  });
  if (error) throw error;
}

export async function createDateExemptionRule(input: { date: string; startTime: string; endTime: string; reason: string }) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("create_date_exemption_rule", { p_date: input.date, p_start_time: input.startTime, p_end_time: input.endTime, p_reason: input.reason, p_note: null });
  if (error) throw error;
  return rowId(data);
}

export async function listDateExemptionRules(workspace: Workspace): Promise<DateExemptionRule[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.from("date_exemption_rules").select("id, workspace, exemption_date, start_time, end_time, reason, created_at, is_active").eq("workspace", workspace).order("exemption_date", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((item) => ({ id: rowId(item.id), workspace: item.workspace as Workspace, exemptionDate: String(item.exemption_date), startTime: item.start_time ?? undefined, endTime: item.end_time ?? undefined, reason: String(item.reason), createdAt: String(item.created_at), isActive: item.is_active !== false }));
}

export async function disableDateExemptionRule(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("disable_date_exemption_rule", { p_rule_id: id });
  if (error) throw error;
}

export async function updateGeneratedUndertimeDetails(id: string, reason: string, informed: string[]) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("update_generated_undertime_details", {
    p_id: id,
    p_reason: reason.trim(),
    p_informed: informed,
  });
  if (error) throw error;
}

export async function moveGeneratedUndertimeToHalfDay(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("move_generated_undertime_to_half_day", { p_id: id });
  if (error) {
    if (import.meta.env.DEV) console.error("move_generated_undertime_to_half_day failed", error);
    const expected = error.message.match(/^(A Half-Day record already exists for this employee and date\.|Only APP ITC HR can move generated Undertime to Half-Day|Active system-generated Undertime not found|Generated Undertime employee cannot be uniquely resolved|Employee is not in the APP\/ITC workspace|A valid scheduled work date is required|Only generated Undertime after the morning work period can be moved to Half-Day)$/);
    throw new Error(expected?.[0] ?? "Could not move this generated Undertime to Half-Day. Please try again or contact support.");
  }
  return rowId(data);
}

export async function restoreConvertedHalfDayToUndertime(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("restore_converted_half_day_to_undertime", { p_half_day_id: id });
  if (error) throw error;
}

export function validateExemptionPicture(file: File) {
  if (!(file.type === "image/jpeg" || file.type === "image/png")) throw new Error("Only JPG, JPEG, and PNG images are allowed.");
  if (file.size > EXEMPTION_IMAGE_MAX_BYTES) throw new Error("Each picture must be 5 MB or smaller.");
}

export async function uploadExemptionPicture(workspace: Workspace, exemptionId: string, file: File): Promise<ExemptionPicture> {
  if (!supabase) throw new Error("Supabase is not configured.");
  validateExemptionPicture(file);
  const safeName = file.name.replace(/[^\w.-]+/g, "_");
  const path = `exemptions/${workspace}/${exemptionId}/${crypto.randomUUID()}-${safeName}`;
  const { error } = await supabase.storage.from(ATTENDANCE_STORAGE_BUCKET).upload(path, file, { upsert: false, contentType: file.type });
  if (error) { console.error("exemption picture upload failed", error); throw new Error("Unable to upload exemption picture."); }
  const { data, error: insertError } = await supabase.from("exemption_pictures").insert({ exemption_id: Number(exemptionId), workspace, storage_path: path, file_name: file.name, content_type: file.type, size_bytes: file.size }).select("id, file_name, storage_path, content_type, size_bytes").single();
  if (insertError) { await supabase.storage.from(ATTENDANCE_STORAGE_BUCKET).remove([path]); console.error("exemption picture metadata insert failed", insertError); throw new Error("Unable to save exemption picture."); }
  return { id: rowId(data.id), fileName: data.file_name, storagePath: data.storage_path, contentType: data.content_type, sizeBytes: data.size_bytes };
}

export async function deleteExemptionPicture(id: string, storagePath: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("exemption_pictures").delete().eq("id", id);
  if (error) { console.error("exemption picture delete failed", error); throw new Error("You do not have permission to modify exemption evidence."); }
  await supabase.storage.from(ATTENDANCE_STORAGE_BUCKET).remove([storagePath]);
}

export async function loadExemptionPictures(workspace: Workspace): Promise<Map<string, ExemptionPicture[]>> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.from("exemption_pictures").select("id, exemption_id, file_name, storage_path, content_type, size_bytes").eq("workspace", workspace);
  if (error) throw error;
  const grouped = new Map<string, ExemptionPicture[]>();
  for (const item of data ?? []) {
    const { data: signed } = await supabase.storage.from(ATTENDANCE_STORAGE_BUCKET).createSignedUrl(item.storage_path, 3600);
    const picture = { id: rowId(item.id), fileName: item.file_name, storagePath: item.storage_path, contentType: item.content_type, sizeBytes: item.size_bytes, url: signed?.signedUrl };
    const key = rowId(item.exemption_id); grouped.set(key, [...(grouped.get(key) ?? []), picture]);
  }
  return grouped;
}

export async function updateExemptionEvidence(id: string, reason: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("update_exemption_evidence", { p_id: Number(id), p_reason: reason.trim() });
  if (error) throw error;
}

export async function deleteExemptionRecord(
  id: string,
  meta: SoftDeleteMeta = {}
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const deletedBy = await getCurrentUserId();
  const patch = buildSoftDeletePatch(
    { ...meta, reason: meta.reason ?? "exemption_deleted" },
    deletedBy
  );

  const { error } = await supabase
    .from("exemptions")
    .update(patch)
    .eq("id", id)
    .eq("is_deleted", false);

  if (error) throw error;
}

export async function deleteLinkedExemptionsForUpload(
  workspace: Workspace,
  ids: string[],
  batchId: string
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return;

  const deletedBy = await getCurrentUserId();
  const patch = buildSoftDeletePatch(
    { batchId, reason: "uploaded_file_linked_exemptions_deleted" },
    deletedBy
  );
  const { data, error } = await supabase
    .from("exemptions")
    .update(patch)
    .eq("workspace", workspace)
    .eq("is_deleted", false)
    .in("id", uniqueIds)
    .select("id");

  if (error) throw error;
  if ((data ?? []).length !== uniqueIds.length) {
    await restoreLinkedExemptionsForUpload(workspace, (data ?? []).map((row) => rowId(row.id)), batchId);
    throw new Error("Some linked exemption records changed before the upload could be removed. No linked exemptions were left in Trash.");
  }
}

export async function restoreLinkedExemptionsForUpload(
  workspace: Workspace,
  ids: string[],
  batchId: string
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (ids.length === 0) return;
  const restoredBy = await getCurrentUserId();
  const { error } = await supabase
    .from("exemptions")
    .update(buildRestorePatch(restoredBy))
    .eq("workspace", workspace)
    .eq("is_deleted", true)
    .eq("deleted_batch_id", batchId)
    .in("id", ids);
  if (error) throw error;
}

export async function deleteManualUndertimeRecord(
  id: string,
  meta: SoftDeleteMeta = {}
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const deletedBy = await getCurrentUserId();
  const patch = buildSoftDeletePatch(
    { ...meta, reason: meta.reason ?? "manual_undertime_deleted" },
    deletedBy
  );

  const { error } = await supabase
    .from("manual_undertimes")
    .update(patch)
    .eq("id", id)
    .eq("is_deleted", false);

  if (error) throw error;
}

export async function deleteAbsenceRecord(
  id: string,
  meta: SoftDeleteMeta = {}
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const deletedBy = await getCurrentUserId();
  const patch = buildSoftDeletePatch(
    { ...meta, reason: meta.reason ?? "absence_deleted" },
    deletedBy
  );

  const { error } = await supabase
    .from("absences")
    .update(patch)
    .eq("id", id)
    .eq("is_deleted", false);

  if (error) throw error;
}

export async function updateMainSystemGeneratedAbsence(
  id: string,
  reason: string,
  informed: string[],
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const cleanedReason = reason.trim();
  if (!cleanedReason) throw new Error("Absence reason is required.");

  const { error } = await supabase
    .from("absences")
    .update({ reason: cleanedReason, informed_to: informed })
    .eq("id", id)
    .eq("workspace", "WAIS")
    .eq("source_type", "system_generated")
    .eq("is_deleted", false);

  if (error) throw error;
}

export async function deleteMainSystemGeneratedAbsence(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const deletedBy = await getCurrentUserId();
  const patch = buildSoftDeletePatch(
    { reason: "MAIN system-generated absence corrected" },
    deletedBy,
  );

  const { error } = await supabase
    .from("absences")
    .update(patch)
    .eq("id", id)
    .eq("workspace", "WAIS")
    .eq("source_type", "system_generated")
    .eq("is_deleted", false);

  if (error) throw error;
}

export async function deleteAbsencesByMonthFromDatabase(
  workspace: Workspace,
  monthKey: string,
  meta: SoftDeleteMeta = {}
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { start, end } = getMonthRange(monthKey);

  const deletedBy = await getCurrentUserId();
  const batchId = meta.batchId ?? createDeleteBatchId();
  const patch = buildSoftDeletePatch(
    { batchId, reason: meta.reason ?? "month_deleted" },
    deletedBy
  );

  const { error } = await supabase
    .from("absences")
    .update(patch)
    .eq("workspace", workspace)
    .eq("is_deleted", false)
    .gte("work_date", start)
    .lt("work_date", end);

  if (error) throw error;
  return batchId;
}

export async function deleteExemptionsByMonthFromDatabase(
  workspace: Workspace,
  monthKey: string,
  meta: SoftDeleteMeta = {}
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { start, end } = getMonthRange(monthKey);

  const deletedBy = await getCurrentUserId();
  const batchId = meta.batchId ?? createDeleteBatchId();
  const patch = buildSoftDeletePatch(
    { batchId, reason: meta.reason ?? "month_deleted" },
    deletedBy
  );

  const { error } = await supabase
    .from("exemptions")
    .update(patch)
    .eq("workspace", workspace)
    .eq("is_deleted", false)
    .gte("work_date", start)
    .lt("work_date", end);

  if (error) throw error;
  return batchId;
}

export async function deleteManualUndertimesByMonthFromDatabase(
  workspace: Workspace,
  monthKey: string,
  meta: SoftDeleteMeta = {}
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { start, end } = getMonthRange(monthKey);

  const deletedBy = await getCurrentUserId();
  const batchId = meta.batchId ?? createDeleteBatchId();
  const patch = buildSoftDeletePatch(
    { batchId, reason: meta.reason ?? "month_deleted" },
    deletedBy
  );

  const { error } = await supabase
    .from("manual_undertimes")
    .update(patch)
    .eq("workspace", workspace)
    .eq("is_deleted", false)
    .gte("work_date", start)
    .lt("work_date", end);

  if (error) throw error;
  return batchId;
}

export async function deleteAttendanceAdjustmentsByDates(
  workspace: Workspace,
  dates: string[],
  meta: SoftDeleteMeta = {}
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const dbDates = dates.map(toDbDate);

  if (dbDates.length === 0) return meta.batchId ?? null;

  const deletedBy = await getCurrentUserId();
  const batchId = meta.batchId ?? createDeleteBatchId();
  const patch = buildSoftDeletePatch(
    { batchId, reason: meta.reason ?? "uploaded_file_cascade" },
    deletedBy
  );

  const tables = ["exemptions", "absences", "manual_undertimes"];

  for (const table of tables) {
    const { error } = await supabase
      .from(table)
      .update(patch)
      .eq("workspace", workspace)
      .eq("is_deleted", false)
      .in("work_date", dbDates);

    if (error) throw error;
  }

  return batchId;
}

export async function saveMemoReads(workspace: Workspace, names: string[]) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const uniqueNames = Array.from(
    new Set(names.map((name) => name.trim()).filter(Boolean))
  );

  if (uniqueNames.length === 0) return;

  const rows = uniqueNames.map((employeeName) => ({
    workspace,
    employee_name: employeeName,
  }));

  const { error } = await supabase.from("memo_reads").insert(rows);

  if (error) throw error;
}

export async function clearWorkspaceAttendanceData(workspace: Workspace) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const deletedBy = await getCurrentUserId();
  const batchId = createDeleteBatchId();
  const patch = buildSoftDeletePatch(
    { batchId, reason: "workspace_cleared" },
    deletedBy
  );

  const tables = [
    "memo_reads",
    "manual_undertimes",
    "absences",
    "exemptions",
    "generated_undertimes",
    "late_records",
    "uploaded_files",
  ];

  const errors: string[] = [];
  let succeeded = 0;
  for (const table of tables) {
    const { error } = await supabase
      .from(table)
      .update(patch)
      .eq("workspace", workspace)
      .eq("is_deleted", false);

    if (error) errors.push(`${table}: ${error.message}`);
    else succeeded += 1;
  }

  return { batchId, succeeded, failed: errors.length, errors };
}

// ---------------------------------------------------------------------------
// Trash / Recycle Bin loader
// ---------------------------------------------------------------------------

export type DeletedRecord<T> = T & {
  deletedAt: string | null;
  deletedBy?: string | null;
  deletedReason: string | null;
  deletedBatchId: string | null;
};

export type DeletedUploadedFileRow = DeletedRecord<{
  id: string;
  fileName: string;
  uploadedAt: string;
  lateCount: number;
  undertimeCount: number;
  exemptionCount: number;
  storagePath: string | null;
}>;

export type DeletedManualHrType =
  | "exemption"
  | "absence"
  | "manual_undertime"
  | "manual_late"
  | "half_day";

export type DeletedManualHrRow = DeletedRecord<{
  id: string;
  type: DeletedManualHrType;
  name: string;
  date: string;
  reason: string;
  details: string | null;
}>;

export interface DeletedAttendanceData {
  uploadedFiles: DeletedUploadedFileRow[];
  manualHrRecords: DeletedManualHrRow[];
}

const ALL_ATTENDANCE_TABLES = [
  "uploaded_files",
  "late_records",
  "generated_undertimes",
  "exemptions",
  "absences",
  "manual_undertimes",
  "memo_reads",
] as const;

/**
 * Load only the uploaded-file rows that are currently visible in the
 * Recycle Bin (in Trash AND not yet hidden via "Remove from Recycle Bin").
 * Cascade rows (lates / undertimes / exemptions / absences / manual
 * undertimes / memo_reads) live in the database but never surface in
 * the UI — they ride with the uploaded file via deleted_batch_id and
 * source_file_id.
 */
export async function loadDeletedAttendanceData(
  workspace: Workspace
): Promise<DeletedAttendanceData> {
  if (!supabase) throw new Error("Supabase is not configured.");

  // Postgres 42P01 (undefined_table) — surfaces if migration 005 hasn't
  // been applied. Fall back to an empty list so the Recycle Bin still
  // loads for every other section.
  const isMissingRelation = (error: { code?: string; message?: string } | null) => {
    if (!error) return false;
    if (error.code === "42P01" || error.code === "PGRST205") return true;
    return /relation .* does not exist/i.test(error.message ?? "");
  };

  const [
    filesResult,
    latesResult,
    undertimesResult,
    exemptionsResult,
    absencesResult,
    manualUndertimesResult,
    manualLatesResult,
    halfDaysResult,
  ] = await Promise.all([
    supabase
      .from("uploaded_files")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", true)
      .eq("removed_from_recycle_bin", false)
      .order("deleted_at", { ascending: false }),
    supabase
      .from("late_records")
      .select("id, source_file_id, deleted_batch_id")
      .eq("workspace", workspace)
      .eq("is_deleted", true)
      .eq("removed_from_recycle_bin", false),
    supabase
      .from("generated_undertimes")
      .select("source_file_id")
      .eq("workspace", workspace)
      .eq("is_deleted", true)
      .eq("removed_from_recycle_bin", false),
    supabase
      .from("exemptions")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", true)
      .eq("removed_from_recycle_bin", false)
      .order("deleted_at", { ascending: false }),
    supabase
      .from("absences")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", true)
      .eq("removed_from_recycle_bin", false)
      .order("deleted_at", { ascending: false }),
    supabase
      .from("manual_undertimes")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", true)
      .eq("removed_from_recycle_bin", false)
      .order("deleted_at", { ascending: false }),
    supabase
      .from("manual_late_records")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", true)
      .eq("removed_from_recycle_bin", false)
      .order("deleted_at", { ascending: false }),
    supabase
      .from("half_day_records")
      .select("*")
      .eq("workspace", workspace)
      .eq("is_deleted", true)
      .eq("removed_from_recycle_bin", false)
      .order("deleted_at", { ascending: false }),
  ]);

  if (filesResult.error) throw filesResult.error;
  if (latesResult.error) throw latesResult.error;
  if (undertimesResult.error) throw undertimesResult.error;
  if (exemptionsResult.error) throw exemptionsResult.error;
  if (absencesResult.error) throw absencesResult.error;
  if (manualUndertimesResult.error) throw manualUndertimesResult.error;
  if (manualLatesResult.error && !isMissingRelation(manualLatesResult.error)) {
    throw manualLatesResult.error;
  }
  if (halfDaysResult.error) throw halfDaysResult.error;

  const lateCountByFile = new Map<string, number>();
  (latesResult.data ?? []).forEach((row) => {
    const key = rowId(row.source_file_id);
    lateCountByFile.set(key, (lateCountByFile.get(key) ?? 0) + 1);
  });

  const undertimeCountByFile = new Map<string, number>();
  (undertimesResult.data ?? []).forEach((row) => {
    const key = rowId(row.source_file_id);
    undertimeCountByFile.set(key, (undertimeCountByFile.get(key) ?? 0) + 1);
  });

  const batchByFileId = new Map<string, string | null>(
    (filesResult.data ?? []).map((file) => [rowId(file.id), file.deleted_batch_id ?? null])
  );
  const sourceLateById = new Map<string, { fileId: string; batchId: string | null }>(
    (latesResult.data ?? []).map((row) => [rowId(row.id), {
      fileId: rowId(row.source_file_id),
      batchId: row.deleted_batch_id ?? null,
    }])
  );
  const exemptionCountByFile = new Map<string, number>();
  const bundledExemptionIds = new Set<string>();
  (exemptionsResult.data ?? []).forEach((exemption) => {
    if (exemption.late_record_id == null || exemption.deleted_batch_id == null) return;
    const source = sourceLateById.get(rowId(exemption.late_record_id));
    if (!source || source.batchId !== exemption.deleted_batch_id || batchByFileId.get(source.fileId) !== source.batchId) return;
    exemptionCountByFile.set(source.fileId, (exemptionCountByFile.get(source.fileId) ?? 0) + 1);
    bundledExemptionIds.add(rowId(exemption.id));
  });

  const uploadedFiles: DeletedUploadedFileRow[] = (filesResult.data ?? []).map(
    (file) => {
      const id = rowId(file.id);
      return {
        id,
        fileName:
          file.file_name ?? file.filename ?? file.name ?? "Uploaded File",
        uploadedAt:
          file.uploaded_at ?? file.created_at ?? new Date().toISOString(),
        lateCount: lateCountByFile.get(id) ?? 0,
        undertimeCount: undertimeCountByFile.get(id) ?? 0,
        exemptionCount: exemptionCountByFile.get(id) ?? 0,
        storagePath: file.storage_path ?? null,
        deletedAt: file.deleted_at ?? null,
        deletedReason: file.deleted_reason ?? null,
        deletedBatchId: file.deleted_batch_id ?? null,
      };
    }
  );

  const manualHrRecords: DeletedManualHrRow[] = [];

  (exemptionsResult.data ?? []).forEach((item) => {
    if (bundledExemptionIds.has(rowId(item.id))) return;
    manualHrRecords.push({
      id: rowId(item.id),
      type: "exemption",
      name: item.employee_name ?? "",
      date: toDisplayDate(item.work_date),
      reason: item.reason ?? "",
      details: null,
      deletedAt: item.deleted_at ?? null,
      deletedReason: item.deleted_reason ?? null,
      deletedBatchId: item.deleted_batch_id ?? null,
    });
  });

  (absencesResult.data ?? []).forEach((item) => {
    manualHrRecords.push({
      id: rowId(item.id),
      type: "absence",
      name: item.employee_name ?? "",
      date: toDisplayDate(item.work_date),
      reason: item.reason ?? "",
      details: null,
      deletedAt: item.deleted_at ?? null,
      deletedReason: item.deleted_reason ?? null,
      deletedBatchId: item.deleted_batch_id ?? null,
    });
  });

  (manualUndertimesResult.data ?? []).forEach((item) => {
    manualHrRecords.push({
      id: rowId(item.id),
      type: "manual_undertime",
      name: item.employee_name ?? "",
      date: toDisplayDate(item.work_date),
      reason: item.reason ?? "",
      details: item.undertime_hours ?? null,
      deletedAt: item.deleted_at ?? null,
      deletedReason: item.deleted_reason ?? null,
      deletedBatchId: item.deleted_batch_id ?? null,
    });
  });

  (manualLatesResult.data ?? []).forEach((item) => {
    manualHrRecords.push({
      id: rowId(item.id),
      type: "manual_late",
      name: item.employee_name ?? "",
      date: toDisplayDate(item.work_date),
      reason: item.reason ?? "",
      details: item.time_in ?? null,
      deletedAt: item.deleted_at ?? null,
      deletedReason: item.deleted_reason ?? null,
      deletedBatchId: item.deleted_batch_id ?? null,
    });
  });

  (halfDaysResult.data ?? []).forEach((item) => {
    const periodLabel = item.absent_period === "morning" ? "Morning Half-Day" : "Afternoon Half-Day";
    const sourceLabel = item.source_generated_undertime_id != null
      ? `From Generated Undertime #${item.source_generated_undertime_id}`
      : item.source_file_name ?? (item.source_type === "system_generated" ? "System Generated" : item.source_type === "attendance_upload" ? "Attendance Upload" : "Manual");
    const schedule = `${formatTime12Hour(String(item.scheduled_start ?? ""))}–${formatTime12Hour(String(item.scheduled_end ?? ""))}`;
    manualHrRecords.push({
      id: rowId(item.id),
      type: "half_day",
      name: item.employee_name ?? "Employee",
      date: toDisplayDate(item.work_date),
      reason: item.reason ?? "",
      details: `${periodLabel}\n${schedule}\n${sourceLabel}`,
      deletedAt: item.deleted_at ?? null,
      deletedBy: item.deleted_by == null ? null : rowId(item.deleted_by),
      deletedReason: item.deleted_reason ?? null,
      deletedBatchId: item.deleted_batch_id ?? null,
    });
  });

  manualHrRecords.sort((a, b) => {
    const aTime = a.deletedAt ? new Date(a.deletedAt).getTime() : 0;
    const bTime = b.deletedAt ? new Date(b.deletedAt).getTime() : 0;
    return bTime - aTime;
  });

  return { uploadedFiles, manualHrRecords };
}

const MANUAL_HR_TABLE_BY_TYPE: Record<DeletedManualHrType, string> = {
  exemption: "exemptions",
  absence: "absences",
  manual_undertime: "manual_undertimes",
  manual_late: "manual_late_records",
  half_day: "half_day_records",
};

export async function restoreManualHrRecord(
  type: DeletedManualHrType,
  id: string
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  if (type === "half_day") {
    const { error } = await supabase.rpc("restore_half_day", { p_id: id });
    if (error) throw error;
    return;
  }

  const restoredBy = await getCurrentUserId();
  const patch = buildRestorePatch(restoredBy);

  const { error } = await supabase
    .from(MANUAL_HR_TABLE_BY_TYPE[type])
    .update(patch)
    .eq("id", id)
    .eq("is_deleted", true);

  if (error) throw error;
}

export async function removeManualHrRecordFromRecycleBin(
  type: DeletedManualHrType,
  id: string
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  if (type === "half_day") {
    const { error } = await supabase.rpc("hide_half_day_from_recycle_bin", { p_id: id });
    if (error) throw error;
    return;
  }

  const removedBy = await getCurrentUserId();
  const patch = buildRemoveFromRecycleBinPatch(removedBy);

  const { error } = await supabase
    .from(MANUAL_HR_TABLE_BY_TYPE[type])
    .update(patch)
    .eq("id", id)
    .eq("is_deleted", true);

  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Recycle Bin actions (batch-first, with source_file_id fallback)
// ---------------------------------------------------------------------------

async function lookupDeletedFileBatchId(
  fileId: string
): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("uploaded_files")
    .select("deleted_batch_id")
    .eq("id", fileId)
    .eq("is_deleted", true)
    .maybeSingle();

  if (error || !data) return null;
  return (data.deleted_batch_id as string | null) ?? null;
}

async function applyPatchByBatchId(
  patch: Record<string, unknown>,
  batchId: string
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  for (const table of ALL_ATTENDANCE_TABLES) {
    const { error } = await supabase
      .from(table)
      .update(patch)
      .eq("deleted_batch_id", batchId)
      .eq("is_deleted", true);

    if (error) throw error;
  }
}

async function applyPatchByFileFallback(
  patch: Record<string, unknown>,
  fileId: string
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  // late_records + generated_undertimes share source_file_id
  const { error: lateError } = await supabase
    .from("late_records")
    .update(patch)
    .eq("source_file_id", fileId)
    .eq("is_deleted", true);
  if (lateError) throw lateError;

  const { error: undertimeError } = await supabase
    .from("generated_undertimes")
    .update(patch)
    .eq("source_file_id", fileId)
    .eq("is_deleted", true);
  if (undertimeError) throw undertimeError;

  // the file row itself
  const { error: fileError } = await supabase
    .from("uploaded_files")
    .update(patch)
    .eq("id", fileId)
    .eq("is_deleted", true);
  if (fileError) throw fileError;
}

/**
 * Restore everything that was moved to Trash together with this uploaded
 * file. Uses the deleted_batch_id if present, otherwise falls back to
 * restoring the file row plus late_records / generated_undertimes by
 * source_file_id.
 */
export async function restoreUploadedFileBatch(fileId: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const restoredBy = await getCurrentUserId();
  const patch = buildRestorePatch(restoredBy);

  const batchId = await lookupDeletedFileBatchId(fileId);

  if (batchId) {
    await applyPatchByBatchId(patch, batchId);
    // Also cover the file row itself in case it doesn't carry the same
    // batch id (defensive).
    const { error } = await supabase
      .from("uploaded_files")
      .update(patch)
      .eq("id", fileId)
      .eq("is_deleted", true);
    if (error) throw error;
  } else {
    await applyPatchByFileFallback(patch, fileId);
  }
}

/**
 * Soft-hide everything that belongs to this uploaded file's delete batch
 * from the Recycle Bin UI. Rows remain in the database for emergency
 * retrieval — nothing is hard-deleted.
 */
export async function removeUploadedFileBatchFromRecycleBin(fileId: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const removedBy = await getCurrentUserId();
  const patch = buildRemoveFromRecycleBinPatch(removedBy);

  const batchId = await lookupDeletedFileBatchId(fileId);

  if (batchId) {
    await applyPatchByBatchId(patch, batchId);
    const { error } = await supabase
      .from("uploaded_files")
      .update(patch)
      .eq("id", fileId)
      .eq("is_deleted", true);
    if (error) throw error;
  } else {
    await applyPatchByFileFallback(patch, fileId);
  }
}

export async function permanentlyDeleteRecycleBinItem(
  kind: "uploaded_file" | DeletedManualHrType,
  id: string,
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("permanently_delete_recycle_bin_item", {
    p_kind: kind,
    p_id: id,
  });
  if (error) throw error;
  if (data !== true) throw new Error("The Recycle Bin item was not found in the current workspace.");
}
