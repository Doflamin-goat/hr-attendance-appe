import { type AdminOffice } from "../../context/AuthContext";
import { useAuth } from "../../context/useAuth";
import { Select } from "./Select";

const labels: Record<AdminOffice, string> = {
  all: "All HR Offices",
  APP: "ITC Plant",
  WAIS: "Main Office",
};

export function AdminOfficeFilter() {
  const { role, adminWorkspaces, adminOffice, setAdminOffice } = useAuth();
  if (role !== "Admin" || adminWorkspaces.length < 2) return null;
  return <div className="w-36 shrink-0"><Select aria-label="HR office" value={adminOffice} centerChevron
      onChange={(event) => setAdminOffice(event.target.value as AdminOffice)}
      className="h-8 rounded-lg px-3 pr-8 text-xs">
      <option value="all">{labels.all}</option>
      {adminWorkspaces.map((office) => <option key={office} value={office}>{labels[office]}</option>)}
    </Select></div>;
}
