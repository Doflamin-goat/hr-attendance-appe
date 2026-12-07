import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useTheme } from "../context/useTheme";

type Props = { title: string; subtitle?: string; children: ReactNode; onClose: () => void; suspendEscape?: boolean; compact?: boolean; narrow?: boolean; compactContent?: boolean; hideHeaderDivider?: boolean };

export function ServiceModal({ title, subtitle, children, onClose, suspendEscape = false, compact = false, narrow = false, compactContent = false, hideHeaderDivider = false }: Props) {
  const { theme } = useTheme();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const suspendRef = useRef(suspendEscape);
  useLayoutEffect(() => { closeRef.current = onClose; suspendRef.current = suspendEscape; }, [onClose, suspendEscape]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.querySelector<HTMLButtonElement>("[data-service-modal-close]")?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (suspendRef.current) return;
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== "Tab") return;
      const focusable = [...(panelRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])") ?? [])];
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => { window.removeEventListener("keydown", onKeyDown); document.body.style.overflow = previousOverflow; previousFocus?.focus(); };
  }, []);

  return createPortal(<div className={`ui-overlay-in fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-2 backdrop-blur-sm sm:p-4 ${theme === "dark" ? "dark" : ""}`} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !suspendEscape) onClose(); }}>
    <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`ui-modal-in flex ${compactContent ? "max-h-[80dvh]" : "max-h-[calc(100dvh-1rem)] sm:max-h-[90dvh]"} w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-border dark:bg-surface ${narrow ? "sm:max-w-[400px]" : compact ? "sm:w-full sm:max-w-2xl" : "sm:w-[85vw] sm:max-w-[1440px]"}`}>
      <div className={`flex shrink-0 items-start justify-between gap-3 ${hideHeaderDivider ? "" : "border-b border-slate-200 dark:border-border"} ${compactContent ? "px-4 py-3" : "px-5 py-4"}`}>
        <div><h2 id={titleId} className="text-lg font-semibold text-slate-900">{title}</h2>{subtitle && <p className="text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}</div>
        <button data-service-modal-close type="button" onClick={onClose} aria-label="Close dialog" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-slate-400 dark:hover:bg-surface-muted"><X className="h-5 w-5" /></button>
      </div>
      <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${compactContent ? "p-3" : "p-3 sm:p-5"}`}>{children}</div>
    </div>
  </div>, document.body);
}
