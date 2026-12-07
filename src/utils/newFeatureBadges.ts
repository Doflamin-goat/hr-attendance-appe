import type { FeatureRelease } from "../config/featureReleases";

const prefix = "watts.feature-first-seen.v2";
const badgeLifetimeMs = 24 * 60 * 60 * 1000;
export const manilaDate = (date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
// Build mode is intentionally absent: deploying a new bundle must not restart the countdown.
export const badgeStorageKey = (accountId: string, feature: FeatureRelease) => `${prefix}:${accountId}:${feature.id}:${feature.releaseId}`;
export const featureAvailable = (feature: FeatureRelease, now = new Date()) => feature.enabled && (!feature.releasedAt || Date.parse(feature.releasedAt) <= now.getTime());

function legacyFirstSeenTime(feature: FeatureRelease, accountId: string, storage: Pick<Storage, "getItem"> | null) {
  const legacyDates = ["prod", "dev"]
    .map(mode => storage?.getItem(`watts.feature-first-seen.v1:${mode}:${accountId}:${feature.id}:${feature.releaseId}`))
    .filter((value): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value));
  if (!legacyDates.length) return null;
  const earliest = Math.min(...legacyDates.map(value => Date.parse(`${value}T00:00:00+08:00`)));
  return Number.isFinite(earliest) ? earliest : null;
}

function firstSeenTime(feature: FeatureRelease, accountId: string, storage: Pick<Storage, "getItem" | "setItem"> | null) {
  const key = badgeStorageKey(accountId, feature);
  const recorded = storage?.getItem(key);
  if (recorded) {
    const parsed = Date.parse(recorded);
    if (Number.isFinite(parsed)) return parsed;
  }
  // Earlier builds saved only a Manila date. Its midnight is the conservative first-seen time.
  const earliest = legacyFirstSeenTime(feature, accountId, storage);
  if (earliest !== null) {
    storage?.setItem(key, new Date(earliest).toISOString());
    return earliest;
  }
  return null;
}

export function badgeEligibleToday(feature: FeatureRelease, accountId: string | null, storage: Pick<Storage, "getItem"> | null, now = new Date()) {
  if (!accountId || !featureAvailable(feature, now)) return false;
  try {
    const first = storage?.getItem(badgeStorageKey(accountId, feature));
    const parsed = first ? Date.parse(first) : legacyFirstSeenTime(feature, accountId, storage);
    return parsed === null || !Number.isFinite(parsed) || now.getTime() - parsed < badgeLifetimeMs;
  } catch { return true; }
}

export function firstSeenBadge(feature: FeatureRelease, accountId: string | null, visible: boolean, storage: Pick<Storage, "getItem" | "setItem"> | null, now = new Date()) {
  if (!accountId || !visible || !featureAvailable(feature, now)) return false;
  try {
    const first = firstSeenTime(feature, accountId, storage);
    if (first !== null) return now.getTime() - first < badgeLifetimeMs;
    storage?.setItem(badgeStorageKey(accountId, feature), now.toISOString());
    return true;
  } catch { return true; }
}

export function millisecondsUntilBadgeExpiry(feature: FeatureRelease, accountId: string, storage: Pick<Storage, "getItem"> | null, now = new Date()) {
  try {
    const first = storage?.getItem(badgeStorageKey(accountId, feature));
    const parsed = first ? Date.parse(first) : NaN;
    return Number.isFinite(parsed) ? Math.max(0, parsed + badgeLifetimeMs - now.getTime()) : badgeLifetimeMs;
  } catch { return badgeLifetimeMs; }
}

export function millisecondsUntilManilaMidnight(now = new Date()) {
  const current = manilaDate(now);
  const next = new Date(`${current}T00:00:00+08:00`).getTime() + 24 * 60 * 60 * 1000;
  return Math.max(1000, next - now.getTime() + 50);
}
