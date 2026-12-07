import { useId, useState } from "react";
import { X } from "lucide-react";
import { normalizeAuthorizationName } from "../../utils/serviceAuthorizationNames";
import { FieldLabel } from "./FieldLabel";
import { ConfirmModal } from "./ConfirmModal";

type Props = {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  onCreate: (value: string) => void;
  onRemove: (value: string) => void;
  required?: boolean;
};

export function ServiceAuthorizationCombobox({ label, value, options, onChange, onCreate, onRemove, required = false }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [removeName, setRemoveName] = useState<string | null>(null);
  const query = normalizeAuthorizationName(value);
  const matches = options.filter((name) => normalizeAuthorizationName(name).includes(query));
  const exact = options.find((name) => normalizeAuthorizationName(name) === query);
  const canAdd = Boolean(query && !exact);
  const optionCount = matches.length + Number(canAdd);
  const highlightedIndex = Math.min(activeIndex, Math.max(0, optionCount - 1));

  const choose = (name: string) => { onChange(name); setOpen(false); };
  const add = () => { onCreate(value); setOpen(false); };

  return <div className="relative min-w-0" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
    <FieldLabel htmlFor={`${listId}-input`} required={required} className="mb-1.5">{label}</FieldLabel>
    <div className="relative">
      <input
        id={`${listId}-input`}
        role="combobox"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={listId}
        autoComplete="off"
        value={value}
        required={required}
        onChange={(event) => { onChange(event.target.value); setActiveIndex(0); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") { setOpen(false); return; }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            if (optionCount) setActiveIndex((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + optionCount) % optionCount);
          }
          if (event.key === "Enter" && open && optionCount) {
            event.preventDefault();
            const index = highlightedIndex;
            if (index < matches.length) choose(matches[index]); else add();
          }
        }}
        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 pr-9 text-sm text-slate-800 placeholder:text-slate-400 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100 dark:border-border-strong dark:bg-surface dark:placeholder:text-slate-500 dark:focus:ring-brand-900"
      />
      {value && <button type="button" aria-label={`Clear ${label}`} title={`Clear ${label}`} onClick={() => { onChange(""); setActiveIndex(0); }} className="absolute inset-y-0 right-2 flex items-center text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>}
    </div>
    {open && <div id={listId} role="dialog" aria-label={`${label} suggestions`} className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-border dark:bg-surface">
      {matches.map((name, index) => <div key={normalizeAuthorizationName(name)} className={`flex items-center gap-1 ${index === highlightedIndex ? "bg-brand-50 dark:bg-brand-900/30" : ""}`}>
        <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(name)} className="min-w-0 flex-1 truncate px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 dark:hover:bg-surface-muted" aria-label={`Use ${name}`} title={name}>{name}</button>
        <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { setOpen(false); setRemoveName(name); }} className="mr-1 rounded p-1.5 text-slate-400 hover:bg-danger-50 hover:text-danger-700" aria-label={`Remove ${name} from suggestions`} title="Remove suggestion"><X className="h-3.5 w-3.5" /></button>
      </div>)}
      {canAdd && <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={add} className="block w-full border-t border-slate-100 px-3 py-2 text-left text-sm font-medium text-brand-700 hover:bg-brand-50 dark:border-border dark:hover:bg-surface-muted">Add “{value.trim().replace(/\s+/g, " ")}”</button>}
      {!optionCount && <p className="px-3 py-2 text-sm text-slate-500">No saved names yet.</p>}
    </div>}
    <span className="sr-only" aria-live="polite">{open && optionCount ? highlightedIndex < matches.length ? `Suggestion ${matches[highlightedIndex]}` : `Add ${value.trim()}` : ""}</span>
    <ConfirmModal open={removeName !== null} title="Remove Saved Suggestion?" tone="warning"
      description={removeName ? `Remove ${removeName} from name suggestions? Existing records will remain unchanged.` : undefined}
      confirmLabel="Remove Suggestion" onConfirm={() => { if (removeName) onRemove(removeName); setRemoveName(null); }} onCancel={() => setRemoveName(null)}/>
  </div>;
}
