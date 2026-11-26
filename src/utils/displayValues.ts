/** Presentation-only formatters for optional values and attendance counts. */
export function displayOptionalValue(value: string | null | undefined): string {
  if (value == null) return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed === "-" || trimmed === "\u2013" || trimmed === "\u2014") return "";
  return value;
}

/** Zero is useful in forms and headline KPIs; this formatter is for record counts only. */
export function displayAttendanceCount(value: number | null | undefined): number | "" {
  return value == null || value === 0 ? "" : value;
}
