import { supabase } from "../lib/supabase";
import { type ServiceWorkspace } from "./serviceService";

export { eligiblePaidRestDate } from "../utils/paidRestEligibility";

export type PaidRestRecord = { id: string; serviceEventId: string; employeeId: string; restDate: string; restStart: string; restEnd: string; remarks: string; status: "active" | "revoked"; afternoonReviewRequired: boolean };
function client() { if (!supabase) throw new Error("Supabase is not configured."); return supabase; }
function failure(error: { message?: string }) { return new Error(error.message || "Paid Rest request failed. Please try again."); }
export async function listPaidRestRecords(workspace: ServiceWorkspace): Promise<PaidRestRecord[]> {
  const { data, error } = await client().from("paid_rest_records").select("*").eq("workspace", workspace).order("rest_date", { ascending: false });
  if (error) throw failure(error);
  return (data ?? []).map((row) => ({ id: String(row.id), serviceEventId: String(row.service_event_id), employeeId: String(row.employee_id), restDate: String(row.rest_date), restStart: String(row.rest_start ?? "").slice(0, 5), restEnd: String(row.rest_end ?? "").slice(0, 5), remarks: String(row.remarks ?? ""), status: row.status === "revoked" ? "revoked" : "active", afternoonReviewRequired: row.afternoon_review_required === true }));
}
export async function createPaidRestRecords(serviceEventId: string, employeeIds: string[], restDate: string, restStart: string, restEnd: string, remarks: string) {
  const { error } = await client().rpc("create_paid_rest_records", { p_service_event_id: serviceEventId, p_employee_ids: employeeIds, p_rest_date: restDate, p_rest_start: restStart, p_rest_end: restEnd, p_remarks: remarks.trim() || null });
  if (error) throw failure(error);
}
export async function updatePaidRestRecord(id: string, employeeIds: string[], restDate: string, restStart: string, restEnd: string, remarks: string) {
  const { error } = await client().rpc("update_paid_rest_record", { p_id: id, p_employee_ids: employeeIds, p_rest_date: restDate, p_rest_start: restStart, p_rest_end: restEnd, p_remarks: remarks.trim() || null });
  if (error) throw failure(error);
}
export async function cancelPaidRestGroup(id: string) {
  const { error } = await client().rpc("cancel_paid_rest_group", { p_id: id });
  if (error) throw failure(error);
}

export async function listPaidRestServiceRefs(workspace: ServiceWorkspace, paidRestIds: string[]): Promise<Map<string, string>> {
  if (paidRestIds.length === 0) return new Map();
  const { data, error } = await client().from("paid_rest_records")
    .select("id, service_events(service_ref)").eq("workspace", workspace).in("id", paidRestIds);
  if (error) throw failure(error);
  return new Map((data ?? []).map((row) => {
    const service = row.service_events as { service_ref?: string } | null;
    return [String(row.id), service?.service_ref ?? "Service unavailable"];
  }));
}

export async function listPaidRestLinkedHalfDayIds(workspace: ServiceWorkspace, paidRestIds: string[]): Promise<Set<string>> {
  if (paidRestIds.length === 0) return new Set();
  const { data, error } = await client().from("half_day_records")
    .select("paid_rest_id").eq("workspace", workspace).eq("is_deleted", false).in("paid_rest_id", paidRestIds);
  if (error) throw failure(error);
  return new Set((data ?? []).map(row => String(row.paid_rest_id)));
}
