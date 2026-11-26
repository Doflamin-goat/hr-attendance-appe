export function hasNewUnreadNotification(previous: ReadonlySet<string> | null, current: ReadonlySet<string>): boolean {
  if (!previous) return false;
  for (const id of current) {
    if (!previous.has(id)) return true;
  }
  return false;
}

export function notificationBadgeLabel(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export function notificationSeenKey(userId: string, workspace: string, role: string): string {
  return `watts-notification-seen:${userId}:${workspace}:${role}`;
}

export function approvalNotificationSeenId(id: string, status: string): string {
  return `approval:${id}:${status}`;
}

export function readSeenNotificationIds(storage: Pick<Storage, "getItem">, key: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveSeenNotificationIds(storage: Pick<Storage, "setItem">, key: string, ids: ReadonlySet<string>, currentIds: readonly string[] = []): void {
  try {
    const active = new Set(currentIds.filter((id) => ids.has(id)));
    const recentObsolete = [...ids].filter((id) => !active.has(id)).slice(-500);
    storage.setItem(key, JSON.stringify([...recentObsolete, ...active]));
  } catch {
    // Seen state still works for this page session when storage is unavailable.
  }
}

export function unseenNotificationIds(currentIds: readonly string[], seenIds: ReadonlySet<string>): string[] {
  return currentIds.filter((id) => !seenIds.has(id));
}
