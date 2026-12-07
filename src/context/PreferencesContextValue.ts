import { createContext } from "react";
import type { Value } from "./PreferencesContext";

export const PreferencesContext = createContext<Value | null>(null);
