import type { Preferences } from "./preferences";
export function formatPreferredDate(value: string | null | undefined, format: Preferences["dateFormat"]) {
  if (!value) return "";
  const date = new Date(value.slice(0,10) + "T12:00:00");
  if (Number.isNaN(date.getTime())) return value;
  if (format === "numeric") return `${String(date.getMonth()+1).padStart(2,"0")}/${String(date.getDate()).padStart(2,"0")}/${date.getFullYear()}`;
  if (format === "day-first") return `${date.getDate()} ${date.toLocaleString("en-US",{month:"short"})} ${date.getFullYear()}`;
  return `${date.toLocaleString("en-US",{month:"short"})}. ${date.getDate()}, ${date.getFullYear()}`;
}
export function formatPreferredTime(value: string | null | undefined, format: Preferences["timeFormat"]) {
  if (!value) return "";
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  return format === "24" ? `${String(hour).padStart(2,"0")}:${match[2]}` : `${hour%12||12}:${match[2]} ${hour<12?"AM":"PM"}`;
}
