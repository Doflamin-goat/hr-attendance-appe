import { useEffect, useMemo, useState } from "react";
import { useEmployees } from "../../context/useEmployees";
import {
  getCachedEmployeePhotoUrl,
  getEmployeePhotoUrl,
  isEmployeePhotoFailed,
  markEmployeePhotoFailed,
  markEmployeePhotoLoaded,
  normalizeEmployeeName,
} from "../../services/employeeService";

type Props = {
  employeeId?: string | null;
  name: string;
  profilePhotoPath?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
  allowNameMatch?: boolean;
};

function employeeInitials(name: string) {
  return name.replace(/,/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
}

export function EmployeeAvatar({ employeeId, name, profilePhotoPath, size = "md", className = "", allowNameMatch = true }: Props) {
  const { employees } = useEmployees();
  const employee = useMemo(() => employees.find((item) => employeeId ? item.id === employeeId : allowNameMatch && normalizeEmployeeName(item.fullName) === normalizeEmployeeName(name)), [employeeId, employees, name, allowNameMatch]);
  const path = profilePhotoPath !== undefined ? profilePhotoPath : employee?.profilePhotoPath ?? null;
  const [photo, setPhoto] = useState<{ path: string; url: string } | null>(() => {
    if (!path) return null;
    const url = getCachedEmployeePhotoUrl(path);
    return url ? { path, url } : null;
  });
  const [failedPath, setFailedPath] = useState<string | null>(() => path && isEmployeePhotoFailed(path) ? path : null);

  useEffect(() => {
    let active = true;
    if (!path || getCachedEmployeePhotoUrl(path) || isEmployeePhotoFailed(path)) return;
    void getEmployeePhotoUrl(path).then((url) => {
      if (active) setPhoto({ path, url });
    }).catch(() => {
      if (active) setFailedPath(path);
    });
    return () => { active = false; };
  }, [path]);

  const dimensions = size === "sm" ? "h-8 w-8 text-[10px]" : size === "lg" ? "h-20 w-20 text-xl" : "h-10 w-10 text-xs";
  const styles = `${dimensions} flex-shrink-0 rounded-full border border-brand-100 bg-brand-50 object-cover text-brand-700 ${className}`;
  const cachedUrl = path ? getCachedEmployeePhotoUrl(path) : null;
  const visibleUrl = cachedUrl ?? (photo?.path === path ? photo.url : null);
  if (path && visibleUrl && failedPath !== path && !isEmployeePhotoFailed(path)) return <img src={visibleUrl} alt={`${name} profile`} loading="lazy" onLoad={() => markEmployeePhotoLoaded(path, visibleUrl)} onError={() => { markEmployeePhotoFailed(path); setFailedPath(path); }} className={styles} />;
  return <div className={`${styles} flex items-center justify-center font-semibold`} aria-label={`${name} initials`}>{employeeInitials(name)}</div>;
}
