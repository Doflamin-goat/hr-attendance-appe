export type AuthorizationNamePreferences = { added: string[]; hidden: string[] };

export const emptyAuthorizationNamePreferences = (): AuthorizationNamePreferences => ({ added: [], hidden: [] });

export function normalizeAuthorizationName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export function serviceAuthorizationSuggestions(recordNames: string[], preferences: AuthorizationNamePreferences): string[] {
  const hidden = new Set(preferences.hidden);
  const unique = new Map<string, string>();
  for (const value of [...recordNames, ...preferences.added]) {
    const name = value.trim().replace(/\s+/g, " ");
    const key = normalizeAuthorizationName(name);
    if (key && !hidden.has(key) && !unique.has(key)) unique.set(key, name);
  }
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
}

export function addAuthorizationName(preferences: AuthorizationNamePreferences, value: string): AuthorizationNamePreferences {
  const name = value.trim().replace(/\s+/g, " ");
  const key = normalizeAuthorizationName(name);
  if (!key) return preferences;
  return {
    added: [...preferences.added.filter((item) => normalizeAuthorizationName(item) !== key), name],
    hidden: preferences.hidden.filter((item) => item !== key),
  };
}

export function hideAuthorizationName(preferences: AuthorizationNamePreferences, value: string): AuthorizationNamePreferences {
  const key = normalizeAuthorizationName(value);
  return {
    added: preferences.added.filter((item) => normalizeAuthorizationName(item) !== key),
    hidden: [...new Set([...preferences.hidden, key])],
  };
}

export function rememberAuthorizationNames(preferences: AuthorizationNamePreferences, names: readonly string[]): AuthorizationNamePreferences {
  return names.reduce((current, name) => current.hidden.includes(normalizeAuthorizationName(name))
    ? current : addAuthorizationName(current, name), preferences);
}

export function readAuthorizationNamePreferences(storage: Pick<Storage, "getItem">, key: string): AuthorizationNamePreferences {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? "null");
    if (!value || typeof value !== "object") return emptyAuthorizationNamePreferences();
    const data = value as Record<string, unknown>;
    return {
      added: Array.isArray(data.added) ? data.added.filter((item): item is string => typeof item === "string") : [],
      hidden: Array.isArray(data.hidden) ? data.hidden.filter((item): item is string => typeof item === "string") : [],
    };
  } catch {
    return emptyAuthorizationNamePreferences();
  }
}
