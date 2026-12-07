import { useEffect, useState } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "../ui";
import { personalTaskCounts, personalTaskKey, readPersonalTasks, writePersonalTasks, type PersonalTask } from "../../utils/personalTasks";

const card = "rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-border dark:bg-surface";
const input = "h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-border dark:bg-surface-muted dark:text-slate-900 dark:placeholder:text-slate-500";
type Draft = Pick<PersonalTask, "title" | "description" | "dueDate" | "dueTime">;
const emptyDraft: Draft = { title: "", description: "", dueDate: "", dueTime: "" };

export function PersonalTasks({ accountId, workspace, today }: { accountId: string; workspace: string; today: string }) {
  return <PersonalTasksContent key={personalTaskKey(accountId, workspace)} accountId={accountId} workspace={workspace} today={today} />;
}

function PersonalTasksContent({ accountId, workspace, today }: { accountId: string; workspace: string; today: string }) {
  const key = personalTaskKey(accountId, workspace);
  const [tasks, setTasks] = useState<PersonalTask[]>(() => readPersonalTasks(key));
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [showAll, setShowAll] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    if (editing === null && !showAll && !deleteId) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { setEditing(null); setShowAll(false); setDeleteId(null); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, showAll, deleteId]);
  const update = (next: PersonalTask[]) => { if (writePersonalTasks(key, next)) { setTasks(next); setStorageError(false); } else setStorageError(true); };
  const ordered = [...tasks].sort((a, b) => Number(a.completed) - Number(b.completed) || a.createdAt.localeCompare(b.createdAt));
  const counts = personalTaskCounts(tasks, today);
  const percent = tasks.length ? Math.round(counts.done / tasks.length * 100) : 0;
  const openNew = () => { setDraft(emptyDraft); setEditing(""); };
  const openEdit = (task: PersonalTask) => { setDraft({ title: task.title, description: task.description, dueDate: task.dueDate, dueTime: task.dueTime }); setShowAll(false); setEditing(task.id); };
  const save = () => {
    const title = draft.title.trim();
    if (!title || title.length > 160 || !accountId || !workspace) return;
    if (editing) update(tasks.map(task => task.id === editing ? { ...task, ...draft, title } : task));
    else update([...tasks, { id: crypto.randomUUID(), ...draft, title, completed: false, createdAt: new Date().toISOString() }]);
    setEditing(null);
  };
  const toggle = (id: string) => update(tasks.map(task => task.id === id ? { ...task, completed: !task.completed } : task));
  const renderTask = (task: PersonalTask) => <li key={task.id} className="flex min-w-0 items-center gap-3 py-3">
    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors duration-300 motion-reduce:transition-none ${task.completed ? "border-brand-200 bg-brand-50 text-brand-700" : "border-border text-slate-500"}`}><Check size={13}/></span>
    <div className="min-w-0 flex-1"><p className={`relative w-fit max-w-full break-words text-sm font-medium leading-5 transition-colors duration-300 motion-reduce:transition-none ${task.completed ? "text-slate-600" : "text-slate-800"}`}><span>{task.title}</span><span className={`pointer-events-none absolute left-0 top-1/2 h-px bg-current transition-[width] duration-300 ease-out motion-reduce:transition-none ${task.completed ? "w-full" : "w-0"}`}/></p>{(task.dueDate || task.dueTime || task.description) && <p className="mt-1 break-words text-xs text-slate-600">{[task.dueDate, task.dueTime, task.description].filter(Boolean).join(" · ")}</p>}</div>
    <button type="button" onClick={() => openEdit(task)} aria-label={`Edit ${task.title}`} className="rounded-md p-1 text-slate-600 hover:bg-surface-muted hover:text-brand-700"><Pencil size={14}/></button>
    <button type="button" onClick={() => setDeleteId(task.id)} aria-label={`Delete ${task.title}`} className="rounded-md p-1 text-slate-600 hover:bg-surface-muted hover:text-danger-700"><Trash2 size={14}/></button>
    <button type="button" onClick={() => toggle(task.id)} aria-label={`${task.completed ? "Uncheck" : "Check"} ${task.title}`} aria-pressed={task.completed} className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-all duration-300 ease-out motion-reduce:transition-none ${task.completed ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 text-slate-400 hover:border-brand-500 hover:text-brand-600 dark:border-border-strong"}`}><Check size={13} className={`transition-all duration-300 motion-reduce:transition-none ${task.completed ? "scale-100 opacity-100" : "scale-75 opacity-0"}`}/></button>
  </li>;
  return <section className={`${card} h-full`} aria-label="My Tasks">
    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="text-sm font-semibold text-slate-900">My Tasks</h2><p className="mt-1 text-xs text-slate-600">{percent}% complete <span className="mx-1 text-slate-400">·</span> {counts.done}/{tasks.length} completed</p></div><Button variant="secondary" size="sm" className="h-7 shrink-0 px-2.5" onClick={openNew} leftIcon={<Plus size={13}/>} disabled={!accountId || !workspace}>New Task</Button></div>
    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-surface-muted"><div className="h-full rounded-full bg-brand-600 transition-[width] duration-300 ease-out motion-reduce:transition-none" style={{ width: `${percent}%` }}/></div>
    <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-slate-600"><span className="rounded-full bg-surface-muted px-2 py-1">Done {counts.done}</span><span className="rounded-full bg-surface-muted px-2 py-1">Due Soon {counts.dueSoon}</span><span className="rounded-full bg-surface-muted px-2 py-1">Later {counts.later}</span></div>
    {storageError && <p role="alert" className="mt-2 text-xs text-danger-700">Browser storage is unavailable. Task changes were not saved.</p>}
    <ul className="mt-2 divide-y divide-slate-100 dark:divide-border">{ordered.slice(0, 5).map(renderTask)}</ul>
    {!tasks.length && <p className="py-4 text-sm text-slate-600">Your personal checklist is empty.</p>}
    <p className="mt-2 text-[11px] text-slate-500">Saved in this browser only. Tasks do not sync across devices and may be lost if browser storage is cleared.</p>
    {tasks.length > 5 && <button type="button" onClick={() => setShowAll(true)} className="mt-4 text-xs font-medium text-brand-700 hover:underline">View All Tasks ({tasks.length})</button>}
    {editing !== null && <div className="ui-overlay-in fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={event => { if (event.target === event.currentTarget) setEditing(null); }}><section role="dialog" aria-modal="true" aria-label={editing ? "Edit Task" : "New Task"} className="ui-modal-in w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-border dark:bg-surface"><div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-border"><h2 className="text-base font-semibold text-slate-900">{editing ? "Edit Task" : "New Task"}</h2><button type="button" onClick={() => setEditing(null)} aria-label="Close" className="text-slate-600"><X size={18}/></button></div><div className="space-y-3 p-5"><label className="block text-xs font-medium text-slate-700">Task Title <span className="text-danger-700">*</span><input autoFocus className={`mt-1 ${input}`} maxLength={160} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })}/></label><label className="block text-xs font-medium text-slate-700">Description<textarea className={`mt-1 min-h-16 py-2 ${input}`} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })}/></label><div className="grid grid-cols-2 gap-3"><label className="block text-xs font-medium text-slate-700">Due Date<input type="date" className={`mt-1 ${input}`} value={draft.dueDate} onChange={event => setDraft({ ...draft, dueDate: event.target.value })}/></label><label className="block text-xs font-medium text-slate-700">Due Time<input type="time" className={`mt-1 ${input}`} value={draft.dueTime} onChange={event => setDraft({ ...draft, dueTime: event.target.value })}/></label></div></div><div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4 dark:border-border"><Button variant="secondary" size="sm" onClick={() => setEditing(null)}>Cancel</Button><Button size="sm" onClick={save} disabled={!draft.title.trim() || draft.title.trim().length > 160}>{editing ? "Save Changes" : "Add Task"}</Button></div></section></div>}
    {showAll && <div className="ui-overlay-in fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={event => { if (event.target === event.currentTarget) setShowAll(false); }}><section role="dialog" aria-modal="true" aria-label="All Tasks" className="ui-modal-in flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-border dark:bg-surface"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold text-slate-900">All Tasks</h2><button type="button" onClick={() => setShowAll(false)} aria-label="Close all tasks" className="text-slate-600"><X size={18}/></button></div><ul className="mt-3 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-border">{ordered.map(renderTask)}</ul></section></div>}
    {deleteId && <div className="ui-overlay-in fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"><section role="alertdialog" aria-modal="true" aria-label="Delete Task" className="ui-modal-in w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-border dark:bg-surface"><h2 className="text-base font-semibold text-slate-900">Delete task?</h2><p className="mt-2 text-sm text-slate-600">This removes it from your personal checklist.</p><div className="mt-5 flex justify-end gap-2"><Button size="sm" variant="secondary" onClick={() => setDeleteId(null)}>Cancel</Button><Button size="sm" variant="danger" onClick={() => { update(tasks.filter(task => task.id !== deleteId)); setDeleteId(null); }}>Delete</Button></div></section></div>}
  </section>;
}
