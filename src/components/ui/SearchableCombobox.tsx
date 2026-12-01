import { useId, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { rankComboboxOptions } from "../../utils/comboboxSearch";
import { FieldLabel } from "./FieldLabel";

type ComboboxOption = { id: string; label: string; secondary?: string; avatar?: ReactNode };

type Props = {
  label: string;
  placeholder?: string;
  options: ComboboxOption[];
  value?: string;
  required?: boolean;
  nativeRequired?: boolean;
  disabled?: boolean;
  emptyText?: string;
  onSelect: (option: ComboboxOption) => void;
  onClear?: () => void;
  onCreateCustom?: (label: string) => void;
  compact?: boolean;
};

export function SearchableCombobox({ label, placeholder = "Search", options, value = "", required, nativeRequired = true, disabled, emptyText = "No matching options.", onSelect, onClear, onCreateCustom, compact = false }: Props) {
  const id = useId();
  const [query, setQuery] = useState(value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const matches = useMemo(() => rankComboboxOptions(options, query), [options, query]);
  const select = (option: ComboboxOption) => { setQuery(option.label); setOpen(false); onSelect(option); };
  const customLabel = query.trim();
  const canCreate = Boolean(onCreateCustom && customLabel && !options.some((option) => option.label.toLocaleLowerCase() === customLabel.toLocaleLowerCase()));
  const optionCount = matches.length + Number(canCreate);

  return <div className="relative w-full" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
    <FieldLabel htmlFor={id} required={required} className={compact ? "sr-only" : "mb-1.5"}>{label.replace(/\s*(?:\*|\((?:optional|required)\))$/i, "")}</FieldLabel>
    <input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-required={required} value={open ? query : value} required={required && nativeRequired} disabled={disabled} placeholder={placeholder} autoComplete="off"
      onFocus={() => { setQuery(value); setActive(0); setOpen(true); }}
      onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); onClear?.(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") { setOpen(false); return; }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); if (optionCount) setActive((current) => (current + (event.key === "ArrowDown" ? 1 : -1) + optionCount) % optionCount); }
        if (event.key === "Enter" && open && optionCount) { event.preventDefault(); if (active < matches.length) select(matches[active]); else if (canCreate) { onCreateCustom?.(customLabel); setQuery(""); setOpen(false); } }
      }}
      className={`${compact ? "h-8 px-2.5 pr-7 text-xs" : "h-10 px-3 text-sm"} w-full rounded-lg border border-slate-300 bg-white text-slate-800 placeholder:text-slate-400 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-border-strong dark:bg-surface dark:placeholder:text-slate-500 dark:focus:ring-brand-900`} />
    {compact && <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 top-2 h-3.5 w-3.5 text-slate-400" />}
    {open && !disabled && <div id={`${id}-list`} role="listbox" className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-border dark:bg-surface">
      {matches.map((option, index) => <button key={option.id} type="button" role="option" aria-selected={option.label === value} onMouseDown={(event) => event.preventDefault()} onClick={() => select(option)} className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 focus:outline-none ${index === active ? "bg-brand-50 dark:bg-brand-900/30" : "hover:bg-slate-50 dark:hover:bg-surface-muted"}`}>
        {option.avatar}<span className="min-w-0 flex-1"><span className="block truncate">{option.label}</span>{option.secondary && <span className="block truncate text-xs text-slate-500 dark:text-slate-500">{option.secondary}</span>}</span>{option.label === value && <Check className="h-4 w-4 flex-none text-brand-700" aria-hidden="true" />}
      </button>)}
      {canCreate && <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { onCreateCustom?.(customLabel); setQuery(""); setOpen(false); }} className="block w-full border-t border-slate-100 px-3 py-2 text-left text-sm font-medium text-brand-700 hover:bg-brand-50 dark:border-border dark:hover:bg-surface-muted">Add “{customLabel}”</button>}
      {!optionCount && <p className="px-3 py-2 text-sm text-slate-500">{emptyText}</p>}
    </div>}
  </div>;
}
