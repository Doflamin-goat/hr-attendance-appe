import type { AdminOffice } from "../../context/AuthContext";

export function activeAdminOffices(offices: ("APP" | "WAIS")[], selected: AdminOffice) {
  return selected === "all" ? offices : offices.filter((office) => office === selected);
}
