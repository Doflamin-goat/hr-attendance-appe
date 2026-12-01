import type { Employee } from "../services/employeeService";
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
export function employeePage<T>(rows: T[], page: number, size: number) {
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  return { pageCount, currentPage, rows: rows.slice((currentPage-1)*size,currentPage*size), first: rows.length ? (currentPage-1)*size+1 : 0, last: Math.min(currentPage*size,rows.length) };
}
