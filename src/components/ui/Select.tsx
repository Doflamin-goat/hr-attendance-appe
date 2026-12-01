import { forwardRef, type SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { FieldLabel } from "./FieldLabel";

type Props = SelectHTMLAttributes<HTMLSelectElement> & {
  label?: string;
  hint?: string;
  error?: string;
  wrapperClassName?: string;
  centerChevron?: boolean;
};

export const Select = forwardRef<HTMLSelectElement, Props>(function Select(
  { label, hint, error, className = "", wrapperClassName = "", centerChevron = false, id, children, ...rest },
  ref
) {
  const selectId = id || rest.name;
  const hasError = Boolean(error);

  return (
    <div className={`w-full ${wrapperClassName}`}>
      {label && (
        <FieldLabel htmlFor={selectId} required={rest.required} className="mb-1.5">{label.replace(/\s*(?:\*|\((?:optional|required)\))$/i, "")}</FieldLabel>
      )}

      <div className="relative">
        <select
          ref={ref}
          id={selectId}
          {...rest}
          className={`box-border w-full h-10 appearance-none rounded-lg border bg-white pl-3 pr-9 text-sm text-slate-800 outline-none transition focus:ring-2 dark:border-border-strong dark:bg-surface ${
            hasError
              ? "border-danger-600 focus:border-danger-600 focus:ring-danger-100 dark:focus:ring-danger-900"
              : "border-slate-300 focus:border-brand-500 focus:ring-brand-100 dark:focus:ring-brand-900"
          } ${className}`}
        >
          {children}
        </select>
        {centerChevron ? <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-2 flex items-center justify-center"><ChevronDown className="h-3.5 w-3.5 text-slate-400" /></span> : <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />}
      </div>

      {error ? (
        <p className="mt-1.5 text-xs text-danger-700">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
});
