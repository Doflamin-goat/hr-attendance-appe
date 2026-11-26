import type { ServiceEvent, ServiceStatus } from "../services/serviceService";

export type ServiceAnalyticsFilter = "all" | ServiceStatus;

export type RankedCount = { key: string; label: string; count: number };

export function filterServiceRecords(events: ServiceEvent[], status: ServiceAnalyticsFilter, recordIds?: string[] | null): ServiceEvent[] {
  return events.filter(event => (status === "all" || event.status === status) && (!recordIds || recordIds.includes(event.id)));
}

export const employeeServiceHistory = (events: ServiceEvent[], employeeId: string) => events.filter(event => event.status === "completed" && event.employeeIds.includes(employeeId));
export const clientServiceHistory = (events: ServiceEvent[], clientKey: string) => events.filter(event => event.status === "completed" && (event.client.trim() || "Not recorded").toLocaleLowerCase() === clientKey);

export function rankServices(events: ServiceEvent[], field: "client" | "purpose" | "employeeIds"): RankedCount[] {
  const counts = new Map<string, RankedCount>();
  for (const event of events) {
    const values = field === "employeeIds" ? [...new Set(event.employeeIds)] : [event[field].trim() || "Not recorded"];
    for (const value of values) {
      const key = field === "employeeIds" ? value : value.toLocaleLowerCase();
      const existing = counts.get(key);
      counts.set(key, { key, label: existing?.label ?? value, count: (existing?.count ?? 0) + 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function aggregateServiceAnalytics(events: ServiceEvent[]) {
  const completed = events.filter(event => event.status === "completed");
  return {
    total: events.length,
    completed: completed.length,
    active: events.filter(event => event.status === "in_service").length,
    cancelled: events.filter(event => event.status === "cancelled").length,
    employees: rankServices(completed, "employeeIds"),
    clients: rankServices(completed, "client"),
  };
}
