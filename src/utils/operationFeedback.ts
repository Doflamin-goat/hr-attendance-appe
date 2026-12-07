/** Safe, user-facing feedback for known database and network failures. */
export function operationError(error: unknown, action: string): string {
  const value = error && typeof error === "object" ? error as { message?: unknown; code?: unknown } : {};
  const message = typeof error === "string" ? error : typeof value.message === "string" ? value.message : error instanceof Error ? error.message : "";
  const code = typeof value.code === "string" ? value.code : "";
  const leave = message.match(/Cannot create Absence for .+? on (\d{4}-\d{2}-\d{2})\. A (pending|approved) (SIL|VL) Leave already covers this period/i);
  if (leave) return `Absence cannot be saved for ${leave[1]}: an ${leave[2].toLowerCase()} ${leave[3].toUpperCase()} Leave already covers that date. Review the Leave record before making an attendance correction.`;
  if (/An absence record already exists/i.test(message) || code === "23505" && /absen/i.test(message))
    return "An Absence already exists for this employee and date. Review the existing record before adding another.";
  if (/Existing Absence conflicts with this Leave/i.test(message))
    return "A recorded Absence conflicts with this Leave request. Review the Absence with HR before submitting or approving Leave.";
  if (/Existing Half-Day conflicts with this Leave/i.test(message))
    return "A Half-Day record conflicts with this Leave request. Review the Half-Day with HR before submitting or approving Leave.";
  if (/Leave duration does not match the configured work schedule/i.test(message))
    return "The Leave duration does not match the configured work schedule. Check the selected date and hours before retrying.";
  if (/Absence employee and workspace do not match|employee identity is required for an Absence/i.test(message))
    return "The selected employee is not verified in this office. Choose an active employee from the current office and retry.";
  if (/An active employee named .* already exists/i.test(message))
    return "An active employee with this name already exists in this HR scope. Open the existing profile before adding another.";
  if (/Employee number .* already belongs to/i.test(message))
    return "This employee number is assigned to another employee. Check the number before saving.";
  if (/Please select a JPG, PNG, or WebP image|Profile photo must be 2 MB or smaller/i.test(message))
    return message;
  if (/profile photo could not be (uploaded|saved|removed)/i.test(message))
    return "The profile photo could not be updated. Check the file and retry; contact support if it continues.";
  if (/Service assignment overlaps an effective Suspension|effective Suspension conflicts with this authorized record/i.test(message))
    return "An effective Suspension conflicts with this record. Ask authorized HR to review the affected date before continuing.";
  if (/Manual attendance conflicts with an effective Suspension date/i.test(message))
    return "An effective Suspension covers this date. Ask authorized HR to review the Suspension before changing attendance.";
  if (/Future dates with attendance effects require authorized source-backed recovery/i.test(message))
    return "Upcoming Suspension dates have attendance evidence. Use the authorized recovery action to review the affected dates.";
  if (/No upcoming dates to cancel/i.test(message))
    return "No cancellable upcoming Suspension dates remain. Served dates require the authorized correction workflow.";
  if (/Suspension (attendance )?impact changed|Suspension date changed/i.test(message))
    return "The Suspension or attendance impact changed while you were reviewing it. Refresh the preview and confirm the updated dates.";
  if (/Missing original APP punches/i.test(message))
    return "The original APP punch rows are unavailable for this date. If you have the original Excel file, review its employee, date and Time In through the verified evidence step; otherwise ask HR to resolve the date manually.";
  if (/APP (Excel source verification|source date|Late snapshot|attendance effects|attendance sources|source is not unique|Late source|upload is deleted|source has no prevented Late Record)|Original APP punches now exist|Existing Late Record conflicts|Verified APP recovery requires/i.test(message))
    return `${message} Review the original Excel file and affected attendance records; resolve any discrepancy manually before retrying.`;
  if (/Attendance day .* is busy/i.test(message))
    return "Attendance for this date is being updated. Wait a moment, refresh, and try again.";
  if (/Suspension attendance reconciliation is incomplete/i.test(message))
    return "This Suspension still has effective dates or unreconciled attendance effects. Review its attendance history with HR before permanent deletion.";
  if (/Suspension date is still referenced by attendance/i.test(message))
    return "An attendance row still references a Suspension date. Ask HR to resolve that link before permanent deletion.";
  if (/Suspension dependency requires manual review/i.test(message))
    return "A related database record needs review before this Suspension can be permanently deleted. Contact support; no records were removed.";
  if (/Deleted Suspension unavailable in this HR scope/i.test(message))
    return "This deleted Suspension is no longer available in your HR office. Refresh the Recycle Bin before trying again.";
  if (code === "42703" || code === "PGRST204" || /column .* does not exist/i.test(message))
    return "The application and database versions may be out of sync. Contact support before retrying this action.";
  if (code === "PGRST202" || code === "42883")
    return "This action is temporarily unavailable. Refresh the page; if it continues, ask support to verify the application service.";
  if (code === "23505")
    return "A record with these details already exists. Review the existing entry before trying again.";
  if (code === "23503" && /Suspension/i.test(action))
    return "A related record still references this Suspension. Ask HR or support to review the dependency; no records were removed.";
  if (code === "23503")
    return "The selected employee or related record is no longer available. Refresh the page and choose an active record.";
  if (code === "23514" || code === "22007")
    return "One or more values are outside the allowed date, time, or status rules. Review the form and try again.";
  if (/permission denied|row-level security|violates row-level security|\b42501\b/i.test(message) || code === "42501")
    return `Your account cannot ${action.toLowerCase()} in this office. Check your office access or contact an administrator.`;
  if (/failed to fetch|networkerror|network request failed/i.test(message))
    return `The connection was interrupted. Check your connection and retry ${action.toLowerCase()}.`;
  return `Could not ${action.toLowerCase()}. Refresh the page and try again; if it continues, contact support with the affected record or date, if applicable.`;
}
