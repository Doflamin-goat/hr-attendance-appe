import { createBrowserRouter } from "react-router";
import { RootLayout } from "../components/layout/RootLayout";
import { ProtectedRoute } from "../components/layout/ProtectedRoute";
import { Dashboard } from "../pages/Dashboard";
import { LateRecords } from "../pages/LateRecords";
import { Exemptions } from "../pages/Exemptions";
import { Absences } from "../pages/Absences";
import { Undertime } from "../pages/Undertime";
import { RecycleBin } from "../pages/RecycleBin";
import { HalfDay } from "../pages/HalfDay";
import { AdminApprovals } from "../pages/AdminApprovals";
import EmployeesPage from "../pages/EmployeesPage";
import EmployeeProfilePage from "../pages/EmployeeProfilePage";
import LoginPage from "../pages/LoginPage";
import { Leave } from "../pages/Leave";
import { About } from "../pages/About";
import { Privacy } from "../pages/Privacy";
import { Contact } from "../pages/Contact";
import { AttendanceRecords } from "../pages/AttendanceRecords";
import { Service } from "../pages/Service";
import { PaidRest } from "../pages/PaidRest";
import Calendar from "../pages/Calendar";
import DepartmentsPage from "../pages/DepartmentsPage";
import DepartmentProfilePage from "../pages/DepartmentProfilePage";
import SettingsPage from "../pages/SettingsPage";
import ResetPasswordPage from "../pages/ResetPasswordPage";
import Suspension from "../pages/Suspension";

export const router = createBrowserRouter([
  {
    path: "/login",
    Component: LoginPage,
  },
  { path: "/about", Component: About },
  { path: "/privacy", Component: Privacy },
  { path: "/contact", Component: Contact },
  { path: "/reset-password", Component: ResetPasswordPage },
  {
    path: "/",
    element: (
      <ProtectedRoute>
        <RootLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, Component: Dashboard },
      { path: "employees", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><EmployeesPage /></ProtectedRoute> },
      { path: "employees/:id", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><EmployeeProfilePage /></ProtectedRoute> },
      { path: "calendar", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><Calendar /></ProtectedRoute> },
      { path: "departments", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><DepartmentsPage /></ProtectedRoute> },
      { path: "departments/view", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><DepartmentProfilePage /></ProtectedRoute> },
      { path: "settings", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><SettingsPage /></ProtectedRoute> },
      { path: "lates", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><LateRecords /></ProtectedRoute> },
      { path: "attendance-records", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><AttendanceRecords /></ProtectedRoute> },
      { path: "exemptions", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><Exemptions /></ProtectedRoute> },
      { path: "suspension", element: <ProtectedRoute allowedRoles={["HR"]}><Suspension /></ProtectedRoute> },
      { path: "absences", element: <ProtectedRoute allowedRoles={["HR"]}><Absences /></ProtectedRoute> },
      { path: "absence-records", element: <ProtectedRoute allowedRoles={["Admin"]}><Absences readOnly /></ProtectedRoute> },
      { path: "leave", element: <ProtectedRoute allowedRoles={["HR"]}><Leave /></ProtectedRoute> },
      { path: "undertime", element: <ProtectedRoute allowedRoles={["HR"]}><Undertime /></ProtectedRoute> },
      { path: "half-day", element: <ProtectedRoute allowedRoles={["HR"]}><HalfDay /></ProtectedRoute> },
      { path: "service", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><Service /></ProtectedRoute> },
      { path: "service/paid-rest", element: <ProtectedRoute allowedRoles={["Admin", "HR"]}><PaidRest /></ProtectedRoute> },
      { path: "recycle-bin", element: <ProtectedRoute allowedRoles={["HR"]}><RecycleBin /></ProtectedRoute> },
      { path: "approvals", element: <ProtectedRoute allowedRoles={["Admin"]}><AdminApprovals /></ProtectedRoute> },
    ],
  },
]);
