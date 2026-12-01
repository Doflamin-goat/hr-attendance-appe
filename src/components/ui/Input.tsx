import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { FieldLabel } from "./FieldLabel";

type Props = InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  hint?: string;
  error?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
};

export const Input = forwardRef<HTMLInputElement, Props>(function Input(
  { label, hint, error, leftIcon, rightIcon, className = "", id, ...rest },
  ref
) {
  const inputId = id || rest.name;
  const hasError = Boolean(error);

  return (
    <div className="w-full">
      {label && (
        <FieldLabel htmlFor={inputId} required={rest.required} className="mb-1.5">{label.replace(/\s*(?:\*|\((?:optional|required)\))$/i, "")}</FieldLabel>
      )}

      <div className="relative">
        {leftIcon && (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
            {leftIcon}
          </span>
        )}

        <input
          ref={ref}
          id={inputId}
          {...rest}
          className={`w-full h-10 rounded-lg border bg-white text-sm text-slate-800 placeholder:text-slate-400 outline-none transition focus:ring-2 focus:ring-offset-0 dark:border-border-strong dark:bg-surface dark:placeholder:text-slate-500 ${
            leftIcon ? "pl-9" : "pl-3"
          } ${rightIcon ? "pr-9" : "pr-3"} ${
            hasError
              ? "border-danger-600 focus:border-danger-600 focus:ring-danger-100 dark:focus:ring-danger-900"
              : "border-slate-300 focus:border-brand-500 focus:ring-brand-100 dark:focus:ring-brand-900"
          } ${className}`}
        />

        {rightIcon && (
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">
            {rightIcon}
          </span>
        )}
      </div>

      {error ? (
        <p className="mt-1.5 text-xs text-danger-700">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
});
