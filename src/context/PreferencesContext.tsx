import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "./AuthContext";
import { defaultPreferences, preferenceKey, readPreferences, type Preferences } from "../utils/preferences";
export type { Preferences } from "../utils/preferences";
type Value = { preferences: Preferences; update: (patch: Partial<Preferences>) => void; reset: () => void };
const Context = createContext<Value | null>(null);
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const id = user?.id ?? null;
  return <AccountPreferences key={id ?? "guest"} id={id}>{children}</AccountPreferences>;
}
function AccountPreferences({ id, children }: { id: string | null; children: ReactNode }) {
  const [preferences, setPreferences] = useState<Preferences>(() => readPreferences(id, typeof window === "undefined" ? null : window.localStorage));
  useEffect(() => { document.documentElement.classList.toggle("ui-animations-off", !preferences.animations); }, [preferences.animations]);
  const update = useCallback((patch: Partial<Preferences>) => {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    if (id) try { window.localStorage.setItem(preferenceKey(id), JSON.stringify(next)); } catch { /* Session preference only. */ }
  }, [id, preferences]);
  const reset = useCallback(() => update(defaultPreferences), [update]);
  const value = useMemo(() => ({ preferences, update, reset }), [preferences, update, reset]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function usePreferences() { const value = useContext(Context); if (!value) throw new Error("PreferencesProvider is missing"); return value; }
