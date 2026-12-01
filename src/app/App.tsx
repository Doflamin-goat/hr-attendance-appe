import { RouterProvider } from "react-router";
import { router } from "./routes";
import { AttendanceProvider } from "../context/AttendanceContext";
import { AuthProvider } from "../context/AuthContext";
import { EmployeesProvider } from "../context/EmployeesContext";
import { ThemeProvider } from "../context/ThemeContext";
import { PreferencesProvider } from "../context/PreferencesContext";
import { ToastProvider } from "../components/ui";

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <PreferencesProvider>
        <EmployeesProvider>
          <AttendanceProvider>
            <RouterProvider router={router} />
            <ToastProvider />
          </AttendanceProvider>
        </EmployeesProvider>
        </PreferencesProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
