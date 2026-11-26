type RestService = { status: string; serviceStart: string; serviceEnd: string | null };
const manilaDate = (timestamp: number) => new Date(timestamp + 8 * 60 * 60 * 1000).toISOString();

export function eligiblePaidRestDate(event: RestService): string | null {
  if (event.status !== "completed" || !event.serviceEnd) return null;
  const start = Date.parse(event.serviceStart);
  const end = Date.parse(event.serviceEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const localStart = manilaDate(start);
  const localEnd = manilaDate(end);
  const date = localEnd.slice(0, 10);
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return localStart.slice(0, 10) < date && localEnd.slice(11, 23) < "08:00:00.000" && day !== 0 ? date : null;
}

export function paidRestPeriod(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Morning";
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (day === 0) return "Not eligible (Sunday)";
  return day === 6 ? "Morning (07:00-11:15)" : "Morning (08:00-12:00)";
}
