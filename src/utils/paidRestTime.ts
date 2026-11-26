export function paidRestDefaultTimes(date: string): { start: string; end: string } {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 6 ? { start: "07:00", end: "11:15" } : { start: "08:00", end: "12:00" };
}

export function validPaidRestTimes(date: string, start: string, end: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return false;
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (day === 0) return false;
  const validClock = (value: string) => Number(value.slice(0, 2)) < 24 && Number(value.slice(3, 5)) < 60;
  if (!validClock(start) || !validClock(end)) return false;
  return start < end && end <= (day === 6 ? "11:15" : "12:00");
}
