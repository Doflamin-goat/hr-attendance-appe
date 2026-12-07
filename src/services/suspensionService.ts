import { supabase } from "../lib/supabase";
import type { SuspensionStatus } from "../utils/suspensionModel";
import { suspensionStatus } from "../utils/suspensionModel";

export type SuspensionImpact = {
  date: string; suspension: boolean; leave: boolean; service: boolean; paid_rest: boolean;
  exemption: boolean; manual_absence: boolean; manual_half_day: boolean; manual_undertime: boolean; manual_late: boolean;
  generated_absences: number; generated_lates: number; generated_undertimes: number;
  generated_half_days: number; source_punches: number; main_punches: number;
};
export type SuspensionCorrectionImpact = {
  date: string; existing_records: number; prevented_records: number;
  source_files: string[]; app_punches: number; main_punches: number;
};
export type VerifiedAppLateSource = {
  date: string; source_file_id: string; source_file_name: string;
  time_in: string; deleted_source_count: number;
};
export type StoredAppLateSource = VerifiedAppLateSource & {
  employee_name: string; late_seconds: number; record_type: "Late Record";
};
export type VerifiedAppLateEvidence = {
  date: string; source_file_id: string; sheet_name: string;
  row_number: string; time_in: string; confirmed: true;
};
export type DeletedSuspension = {
  id: string; employee_id: string; workspace: "APP" | "WAIS"; hr_scope: "ITC" | "MAIN";
  reason: string; deleted_at: string; deleted_by: string; effective_dates: string[];
};
export type SuspensionRestoreImpact = { dates: string[]; attendance: SuspensionImpact[] };
export type SuspensionRecord = {
  id: string; employeeId: string; workspace: "APP" | "WAIS"; hrScope: "ITC" | "MAIN";
  scheduleMode: "range" | "multiple"; reason: string; offenseNumber: number;
  memoReference: string; authorizedBy: string; approvedBy: string;
  dates: { date: string; state: "effective" | "cancelled"; reviewRequired: boolean }[];
  cancelledAt: string | null; createdAt: string; status: SuspensionStatus;
};
export type SuspensionInput = {
  id?: string; requestId?: string; employeeId: string; scheduleMode: "range" | "multiple"; dates: string[];
  reason: string; offenseNumber: number; memoReference: string; authorizedBy: string; approvedBy: string;
};
const db = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase; };
export async function listSuspensions(): Promise<SuspensionRecord[]> {
  const { data, error } = await db().from("suspensions")
    .select("id,employee_id,workspace,hr_scope,schedule_mode,reason,offense_number,memo_reference,authorized_by,approved_by,cancelled_at,created_at,suspension_dates(work_date,state,review_required)")
    .eq("is_deleted", false).order("created_at", { ascending: false }).limit(1001);
  if (error) throw new Error(error.code === "42P01" || error.code === "PGRST205"
    ? "Suspension is unavailable until migration 080 is reviewed and applied."
    : error.message);
  if ((data?.length ?? 0) > 1000) throw new Error("Suspension registry exceeds the current 1,000-record query limit; refine the query before using this view or report.");
  return (data ?? []).map((row) => {
    const dates = (row.suspension_dates ?? []).map((date) => ({ date: date.work_date, state: date.state as "effective" | "cancelled", reviewRequired: date.review_required }));
    const effective = dates.filter((date) => date.state === "effective").map((date) => date.date);
    return { id: row.id, employeeId: row.employee_id, workspace: row.workspace as "APP" | "WAIS", hrScope: row.hr_scope as "ITC" | "MAIN", scheduleMode: row.schedule_mode as "range" | "multiple", reason: row.reason, offenseNumber: row.offense_number, memoReference: row.memo_reference ?? "", authorizedBy: row.authorized_by, approvedBy: row.approved_by, dates, cancelledAt: row.cancelled_at, createdAt: row.created_at, status: suspensionStatus(effective, effective.length === 0 && !!row.cancelled_at) };
  });
}
export async function suspensionImpact(input: SuspensionInput): Promise<SuspensionImpact[]> {
  const { data, error } = await db().rpc("suspension_impact", { p_employee_id: input.employeeId, p_dates: input.dates, p_exclude_id: input.id ?? null });
  if (error) throw new Error(error.message);
  return (data ?? []) as SuspensionImpact[];
}
export async function saveSuspension(input: SuspensionInput, confirmImpact: boolean): Promise<void> {
  const { error } = await db().rpc("save_suspension", {
    p_id: input.id ?? null, p_employee_id: input.employeeId, p_schedule_mode: input.scheduleMode,
    p_dates: input.dates, p_reason: input.reason.trim(), p_offense_number: input.offenseNumber,
    p_memo_reference: input.memoReference.trim() || null, p_authorized_by: input.authorizedBy.trim(),
    p_approved_by: input.approvedBy.trim(), p_confirm_impact: confirmImpact,
    p_request_id: input.id ? null : input.requestId,
  });
  if (error) throw new Error(error.message);
}
export async function cancelSuspension(id: string, reason: string): Promise<void> {
  const { error } = await db().rpc("cancel_suspension", { p_id: id, p_reason: reason.trim() });
  if (error) throw new Error(error.message);
}
export async function suspensionCorrectionImpact(id: string, dates: string[]): Promise<SuspensionCorrectionImpact[]> {
  const { data, error } = await db().rpc("suspension_correction_impact", { p_id: id, p_dates: dates });
  if (error) throw new Error(error.message);
  return (data ?? []) as SuspensionCorrectionImpact[];
}
export async function correctSuspensionDates(id: string, dates: string[], reason: string,
  impact: SuspensionCorrectionImpact[]): Promise<void> {
  const { error } = await db().rpc("correct_suspension_dates", {
    p_id: id, p_dates: dates, p_reason: reason.trim(), p_confirm_impact: true,
    p_expected_impact: impact,
  });
  if (error) throw new Error(error.message);
}
export async function deleteSuspension(id: string, reason: string, impact: SuspensionCorrectionImpact[]): Promise<void> {
  const { error } = await db().rpc("delete_suspension", {
    p_id: id, p_reason: reason.trim(), p_confirm_impact: true, p_expected_impact: impact,
  });
  if (error) throw new Error(error.message);
}
export async function previewVerifiedAppLate(id: string, date: string): Promise<VerifiedAppLateSource> {
  const { data, error } = await db().rpc("suspension_verified_app_late_preview", { p_id: id, p_date: date });
  if (error) throw new Error(error.message);
  return data as VerifiedAppLateSource;
}
export async function previewStoredAppLate(id: string, date: string): Promise<StoredAppLateSource> {
  const { data, error } = await db().rpc("suspension_stored_app_late_preview", { p_id: id, p_date: date });
  if (error) throw new Error(error.message);
  return data as StoredAppLateSource;
}
export async function deleteSuspensionWithStoredAppLate(id: string, reason: string,
  impact: SuspensionCorrectionImpact[], source: StoredAppLateSource): Promise<void> {
  const { error } = await db().rpc("delete_suspension_stored_app_late", {
    p_id: id, p_reason: reason.trim(), p_confirm_impact: true,
    p_expected_impact: impact,
    p_verified_app_late: { date: source.date, source_file_id: source.source_file_id,
      time_in: source.time_in, evidence_mode: "stored_snapshot", confirmed: true },
  });
  if (error) throw new Error(error.message);
}
export async function deleteSuspensionWithVerifiedAppLate(id: string, reason: string,
  impact: SuspensionCorrectionImpact[], evidence: VerifiedAppLateEvidence): Promise<void> {
  const { error } = await db().rpc("delete_suspension_verified_app_late", {
    p_id: id, p_reason: reason.trim(), p_confirm_impact: true,
    p_expected_impact: impact, p_verified_app_late: evidence,
  });
  if (error) throw new Error(error.message);
}
export async function listDeletedSuspensions(): Promise<DeletedSuspension[]> {
  const { data, error } = await db().rpc("list_deleted_suspensions");
  if (error) throw new Error(error.message);
  return (data ?? []) as DeletedSuspension[];
}
export async function suspensionRestoreImpact(id: string): Promise<SuspensionRestoreImpact> {
  const { data, error } = await db().rpc("suspension_restore_impact", { p_id: id });
  if (error) throw new Error(error.message);
  return data as SuspensionRestoreImpact;
}
export async function restoreSuspension(id: string, reason: string, impact: SuspensionRestoreImpact): Promise<void> {
  const { error } = await db().rpc("restore_suspension", {
    p_id: id, p_reason: reason.trim(), p_confirm_impact: true, p_expected_impact: impact,
  });
  if (error) throw new Error(error.message);
}
export async function permanentlyDeleteSuspension(id: string, reason: string): Promise<void> {
  const { error } = await db().rpc("permanently_delete_suspension", {
    p_id: id, p_reason: reason.trim() || null,
  });
  if (error) throw error;
}
export async function activeSuspensionCount(): Promise<number> {
  const { data, error } = await db().rpc("active_suspension_count");
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}
