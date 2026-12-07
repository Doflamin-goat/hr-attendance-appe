import { createContext } from "react";
import type { AttendanceState } from "./AttendanceContext";

export const AttendanceContext = createContext<AttendanceState | undefined>(undefined);
