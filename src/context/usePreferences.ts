import { useContext } from "react";
import { PreferencesContext } from "./PreferencesContextValue";

export function usePreferences() {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error("PreferencesProvider is missing");
  return value;
}
