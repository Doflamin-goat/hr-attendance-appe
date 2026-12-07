import type { Employee } from "../services/employeeService";
export function unifiedAdminCompany(employee: Pick<Employee,"workspace"|"employer">): string {
  return employee.employer === "WATTS APP" ? "APP" : employee.employer;
}
export function employeeDirectoryDistribution(employees: Pick<Employee,"id"|"employer"|"employmentStatus"|"isDeleted">[]) {
  const unique = [...new Map(employees.map((employee) => [employee.id, employee])).values()];
  const active = unique.filter((employee) => !employee.isDeleted && employee.employmentStatus === "active");
  return {
    total: unique.length,
    app: active.filter((employee) => employee.employer === "APP" || employee.employer === "WATTS APP").length,
    wais: active.filter((employee) => employee.employer === "WAIS" || employee.employer === "M2B").length,
    inactive: unique.length - active.length,
  };
}
export function employeeCompanyDistribution(employees: Pick<Employee,"id"|"employer"|"employmentStatus"|"isDeleted">[], totalHeadcount?: number) {
  const unique = [...new Map(employees.map((employee) => [employee.id, employee])).values()];
  const denominator = totalHeadcount ?? unique.length;
  const counts = new Map<string, number>();
  for (const employee of unique.filter((item) => !item.isDeleted && item.employmentStatus === "active")) {
    const company = employee.employer.trim();
    counts.set(company, (counts.get(company) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([name, count]) => ({
    name,
    count,
    percentage: denominator ? Math.round(count / denominator * 100) : 0,
  }));
}
export function employeePage<T>(rows: T[], page: number, size: number) {
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  return { pageCount, currentPage, rows: rows.slice((currentPage-1)*size,currentPage*size), first: rows.length ? (currentPage-1)*size+1 : 0, last: Math.min(currentPage*size,rows.length) };
}
