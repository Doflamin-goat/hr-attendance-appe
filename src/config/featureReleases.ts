export type NewFeatureId = "calendar" | "departments" | "settings" | "suspension";
export type FeatureRelease = { id: NewFeatureId; releaseId: string; label: "NEW"; releasedAt: string | null; enabled: boolean };

// Set releasedAt to an approved ISO timestamp only when its frontend is released to production.
// A new releaseId intentionally starts a new first-seen cycle; ordinary builds must keep IDs stable.
export const featureReleases: readonly FeatureRelease[] = [
  { id: "calendar", releaseId: "calendar-v1", label: "NEW", releasedAt: null, enabled: true },
  { id: "departments", releaseId: "departments-v1", label: "NEW", releasedAt: null, enabled: true },
  { id: "settings", releaseId: "settings-v1", label: "NEW", releasedAt: null, enabled: true },
  { id: "suspension", releaseId: "suspension-v1", label: "NEW", releasedAt: null, enabled: true },
];
