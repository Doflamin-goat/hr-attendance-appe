import type { FeatureRelease } from "../config/featureReleases";

const prefix = "watts.feature-first-seen.v1";
export const manilaDate = (date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
export const badgeStorageKey = (accountId: string, feature: FeatureRelease, development: boolean) => `${prefix}:${development ? "dev" : "prod"}:${accountId}:${feature.id}:${feature.releaseId}`;
export const featureAvailable = (feature: FeatureRelease, development: boolean, now = new Date()) => feature.enabled && (development || (!!feature.releasedAt && Date.parse(feature.releasedAt) <= now.getTime()));
export function badgeEligibleToday(feature: FeatureRelease, accountId: string | null, development: boolean, storage: Pick<Storage, "getItem"> | null, now = new Date()) {
  if (!accountId || !featureAvailable(feature, development, now)) return false;
  try { const first = storage?.getItem(badgeStorageKey(accountId,feature,development)); return !first || !/^\d{4}-\d{2}-\d{2}$/.test(first) || first === manilaDate(now); }
  catch { return true; }
}

export function firstSeenBadge(feature: FeatureRelease, accountId: string | null, visible: boolean, development: boolean, storage: Pick<Storage, "getItem" | "setItem"> | null, now = new Date()) {
  if (!accountId || !visible || !featureAvailable(feature, development, now)) return false;
  const today = manilaDate(now);
  try {
    const key = badgeStorageKey(accountId, feature, development);
    const firstSeen = storage?.getItem(key);
    if (!firstSeen || !/^\d{4}-\d{2}-\d{2}$/.test(firstSeen)) { storage?.setItem(key, today); return true; }
    return firstSeen === today;
  } catch { return true; }
}

export function millisecondsUntilManilaMidnight(now = new Date()) {
  const current = manilaDate(now);
  const next = new Date(`${current}T00:00:00+08:00`).getTime() + 24 * 60 * 60 * 1000;
  return Math.max(1000, next - now.getTime() + 50);
}
