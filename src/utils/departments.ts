import type { Employee, Employer } from "../services/employeeService";
export type DepartmentGroup = { name: string; employees: Employee[]; active: Employee[]; inactive: Employee[]; companyCounts: Partial<Record<Employer, number>> };
export const employeeActive = (employee: Employee) => !employee.isDeleted && employee.employmentStatus === "active";
export function groupDepartments(employees: Employee[]): DepartmentGroup[] {
  const groups = new Map<string, Employee[]>();
  for (const employee of employees) {
    const name = employee.department?.trim() || "Unassigned";
    groups.set(name, [...(groups.get(name) ?? []), employee]);
  }
  return [...groups].map(([name, members]) => {
    const active = members.filter(employeeActive);
    const companyCounts: Partial<Record<Employer, number>> = {};
    for (const member of active) companyCounts[member.employer] = (companyCounts[member.employer] ?? 0) + 1;
    return { name, employees: members, active, inactive: members.filter(member => !employeeActive(member)), companyCounts };
  }).sort((a,b) => a.name === "Unassigned" ? 1 : b.name === "Unassigned" ? -1 : a.name.localeCompare(b.name));
}
