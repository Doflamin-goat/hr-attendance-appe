import { createContext } from "react";
import type { EmployeesState } from "./EmployeesContext";

export const EmployeesContext = createContext<EmployeesState | undefined>(undefined);
