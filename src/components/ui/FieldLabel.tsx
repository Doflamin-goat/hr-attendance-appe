import type { ReactNode } from "react";

export function FieldLabel({ htmlFor, required = false, className = "", children }: {
  htmlFor?: string; required?: boolean; className?: string; children: ReactNode;
}) {
  return <label htmlFor={htmlFor} className={`block text-sm font-medium text-slate-700 ${className}`}>
    {children}{required && <span aria-hidden="true" className="ml-1 text-danger-600">*</span>}
  </label>;
}
