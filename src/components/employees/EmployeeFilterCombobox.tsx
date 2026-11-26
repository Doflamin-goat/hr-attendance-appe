import type { Employee } from "../../services/employeeService";
import { SearchableCombobox } from "../ui";
import { EmployeeAvatar } from "./EmployeeAvatar";

type Props = {
  employees: Employee[];
  selectedEmployeeId: string;
  onChange: (employeeId: string) => void;
  label?: string;
  disabled?: boolean;
};

export function EmployeeFilterCombobox({ employees, selectedEmployeeId, onChange, label = "Search Employee", disabled = false }: Props) {
  const options = [...employees]
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .map((employee) => ({ id: employee.id, label: employee.fullName, secondary: `${employee.employer} · ${employee.workspace}`, avatar: <EmployeeAvatar employeeId={employee.id} name={employee.fullName} profilePhotoPath={employee.profilePhotoPath} size="sm" /> }));
  const selectedLabel = options.find((option) => option.id === selectedEmployeeId)?.label ?? "";

  return <div>
    <SearchableCombobox label={label} placeholder="Search or select employee" emptyText="No matching employees." disabled={disabled} options={options} value={selectedLabel} onSelect={(option) => onChange(option.id)} onClear={() => onChange("")} />
    {selectedEmployeeId && !disabled ? <button type="button" className="mt-1.5 text-xs font-medium text-brand-700 hover:text-brand-800" onClick={() => onChange("")}>{label === "Employee Name" ? "Clear employee selection" : "Clear employee filter"}</button> : null}
  </div>;
}
