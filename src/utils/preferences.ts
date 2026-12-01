export type Preferences = { rows: 10 | 25 | 50; dateFormat: "short" | "numeric" | "day-first"; timeFormat: "12" | "24"; animations: boolean; sidebar: "expanded" | "collapsed" | "hover" };
export const defaultPreferences: Preferences = { rows: 10, dateFormat: "short", timeFormat: "12", animations: true, sidebar: "hover" };
export const preferenceKey = (id: string) => `watts.preferences.v1:${id}`;
export function readPreferences(id: string | null, storage: Pick<Storage, "getItem"> | null): Preferences {
  if (!id || !storage) return defaultPreferences;
  try {
    const value = JSON.parse(storage.getItem(preferenceKey(id)) ?? "null");
    const legacySidebar = storage.getItem("watts-sidebar-mode") ?? "";
    return {
      rows: [10,25,50].includes(value?.rows) ? value.rows : 10,
      dateFormat: ["short","numeric","day-first"].includes(value?.dateFormat) ? value.dateFormat : "short",
      timeFormat: ["12","24"].includes(value?.timeFormat) ? value.timeFormat : "12",
      animations: typeof value?.animations === "boolean" ? value.animations : true,
      sidebar: ["expanded","collapsed","hover"].includes(value?.sidebar) ? value.sidebar : (["expanded","collapsed","hover"].includes(legacySidebar) ? legacySidebar : "hover"),
    };
  } catch { return defaultPreferences; }
}
