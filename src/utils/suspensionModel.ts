import { manilaDate } from "./newFeatureBadges.ts";

export type SuspensionStatus = "Upcoming" | "Active" | "In Progress" | "Completed" | "Cancelled";

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
export function validSuspensionDate(value: string): boolean {
  if (!datePattern.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function scheduledSuspensionDay(value: string): boolean {
  return validSuspensionDate(value) && new Date(`${value}T00:00:00Z`).getUTCDay() !== 0;
}

export function suspensionDates(mode: "range" | "multiple", start: string, end: string, selected: string[]): string[] {
  if (mode === "multiple") {
    if (!selected.length || selected.some(date => !scheduledSuspensionDay(date)) || new Set(selected).size !== selected.length) {
      throw new Error("Choose distinct scheduled working dates; Sunday cannot be included.");
    }
    return [...selected].sort();
  }
  if (!validSuspensionDate(start) || !validSuspensionDate(end) || end < start) throw new Error("Choose a valid suspension start and end.");
  const result: string[] = [];
  for (let time = Date.parse(`${start}T00:00:00Z`); time <= Date.parse(`${end}T00:00:00Z`); time += 86400000) {
    const date = new Date(time).toISOString().slice(0, 10);
    if (scheduledSuspensionDay(date)) result.push(date);
  }
  if (!result.length) throw new Error("The range has no scheduled working dates.");
  return result;
}

export function suspensionStatus(dates: string[], cancelled = false, now = new Date()): SuspensionStatus {
  if (cancelled) return "Cancelled";
  const today = manilaDate(now);
  const effective = [...dates].sort();
  if (effective.includes(today)) return "Active";
  if (!effective.length || effective[0] > today) return "Upcoming";
  if (effective.at(-1)! < today) return "Completed";
  return "In Progress";
}

export function offenseLabel(number: number): string {
  const suffix = number % 100 >= 11 && number % 100 <= 13 ? "th" : number % 10 === 1 ? "st" : number % 10 === 2 ? "nd" : number % 10 === 3 ? "rd" : "th";
  return `${number}${suffix} Offense`;
}
