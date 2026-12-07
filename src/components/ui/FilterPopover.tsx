import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SlidersHorizontal } from "lucide-react";

type Props = { children: ReactNode; activeCount?: number };

export function FilterPopover({ children, activeCount = 0 }: Props) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: -1000, top: -1000 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const rect = trigger.getBoundingClientRect();
      const { width, height } = panel.getBoundingClientRect();
      const gap = 6;
      const margin = 8;
      const left = Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin));
      const above = window.innerHeight - rect.bottom < height + gap && rect.top > window.innerHeight - rect.bottom;
      const top = above ? Math.max(margin, rect.top - height - gap) : Math.min(rect.bottom + gap, window.innerHeight - height - margin);
      setPosition(previous => previous.left === left && previous.top === top ? previous : { left, top });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node) && !triggerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); triggerRef.current?.focus(); }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape); };
  }, [open]);

  return <>
    <button ref={triggerRef} type="button" aria-label="Filters" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(value => !value)} className={`relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${open || activeCount ? "border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-300 dark:bg-brand-300 dark:text-white" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-border-strong dark:bg-surface dark:text-slate-400 dark:hover:bg-surface-muted"}`}>
      <SlidersHorizontal className="h-3.5 w-3.5" />
      {activeCount > 0 && <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full border border-white bg-brand-700 px-0.5 text-[9px] font-semibold text-white dark:border-surface dark:bg-brand-300 dark:text-white">{activeCount}</span>}
    </button>
    {open && createPortal(<div ref={panelRef} role="dialog" aria-label="Filters" style={{ position: "fixed", left: position.left, top: position.top, zIndex: 1000 }} className="w-[min(18rem,calc(100vw-1rem))] max-h-[calc(100vh-1rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 shadow-lg dark:bg-surface">
      <p className="mb-3 text-xs font-semibold text-slate-900">Filters</p>
      <div className="space-y-3">{children}</div>
    </div>, document.body)}
  </>;
}
