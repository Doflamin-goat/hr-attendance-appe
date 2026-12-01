import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import "./RowActionMenu.css";

export type RowActionMenuItem = {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
};

type RowActionMenuProps = {
  label: string;
  items: RowActionMenuItem[];
};

export function RowActionMenu({ label, items }: RowActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: -1000, top: -1000 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const placeMenu = () => {
      const trigger = triggerRef.current;
      const menu = menuRef.current;
      if (!trigger || !menu) return;
      const rect = trigger.getBoundingClientRect();
      const { width, height } = menu.getBoundingClientRect();
      const margin = 8;
      const gap = 4;
      const menuWidth = width || 192;
      const menuHeight = height || 112;
      const left = Math.max(margin, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - margin));
      const below = window.innerHeight - rect.bottom;
      const above = rect.top;
      const opensAbove = below < menuHeight + gap && above > below;
      const top = opensAbove
        ? Math.max(margin, rect.top - menuHeight - gap)
        : Math.max(margin, Math.min(rect.bottom + gap, window.innerHeight - menuHeight - margin));
      setPosition(current => current.left === left && current.top === top ? current : { left, top });
    };
    placeMenu();
    window.addEventListener("resize", placeMenu);
    window.addEventListener("scroll", placeMenu, true);
    return () => {
      window.removeEventListener("resize", placeMenu);
      window.removeEventListener("scroll", placeMenu, true);
    };
  }, [open, items.length]);

  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  };

  useEffect(() => {
    if (!open) return;
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close(true);
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [open]);

  const openMenu = () => {
    setOpen(true);
    requestAnimationFrame(() => menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus());
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const options = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    if (!options.length) return;
    event.preventDefault();
    const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex = event.key === "Home" ? 0
      : event.key === "End" ? options.length - 1
      : event.key === "ArrowDown" ? (currentIndex + 1) % options.length
      : (currentIndex <= 0 ? options.length - 1 : currentIndex - 1);
    options[nextIndex].focus();
  };

  return <>
    <button
      ref={triggerRef}
      type="button"
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={() => { if (open) close(true); else openMenu(); }}
      onKeyDown={event => {
        if (open || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
        event.preventDefault();
        openMenu();
      }}
      className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-slate-400 dark:hover:bg-surface-muted"
    >
      <MoreHorizontal className="h-4 w-4" />
    </button>
    {open && createPortal(<>
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close row actions"
        className="fixed inset-0 z-[79] cursor-default bg-transparent"
        onClick={() => close()}
      />
      <div
        ref={menuRef}
        role="menu"
        aria-label={label + " menu"}
        onKeyDown={onMenuKeyDown}
        style={position}
        className="employee-action-menu fixed z-[80] w-48 max-w-[calc(100vw-16px)] rounded-xl border border-slate-200 bg-white p-1 shadow-xl dark:border-border dark:bg-surface"
      >
        {items.map(item => (
          <button
            key={item.label}
            role="menuitem"
            type="button"
            disabled={item.disabled}
            onClick={() => { close(); item.onSelect(); }}
            className={[
              "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors focus:outline-none focus:bg-slate-50 dark:focus:bg-surface-muted",
              item.destructive ? "text-danger-600 hover:bg-danger-50 dark:hover:bg-danger-950/30" : "text-slate-700 hover:bg-slate-50 dark:hover:bg-surface-muted",
              "disabled:cursor-not-allowed disabled:opacity-50",
            ].join(" ")}
          >
            <span className={"flex h-4 w-4 shrink-0 items-center justify-center " + (item.destructive ? "text-danger-600" : "text-slate-400")} aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </>, document.body)}
  </>;
}
