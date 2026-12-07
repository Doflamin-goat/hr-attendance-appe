import { useState } from "react";
import { CircleUserRound, Palette, Monitor, Info, Sun, Moon, Laptop, PanelLeft, LogOut, Mail, RotateCcw, ShieldCheck, ListChecks, Headset } from "lucide-react";
import { useAuth } from "../context/useAuth";
import { type ThemeMode } from "../context/ThemeContext";
import { useTheme } from "../context/useTheme";
import { type Preferences } from "../context/PreferencesContext";
import { usePreferences } from "../context/usePreferences";
import { supabase } from "../lib/supabase";
import { WattsIcon } from "../components/branding/WattsIcon";
import { ConfirmModal } from "../components/ui/ConfirmModal";
import { operationError } from "../utils/operationFeedback";

type Section = "My Account" | "Appearance" | "Display" | "About";
const sections = [{ name: "My Account", icon: CircleUserRound }, { name: "Appearance", icon: Palette }, { name: "Display", icon: Monitor }, { name: "About", icon: Info }] as const;
const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
const muted = "text-sm text-slate-500";
const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 transition-colors hover:bg-slate-50";
export default function SettingsPage() {
  const { user, email, role, workspace, hrScope, signOut } = useAuth();
  const { mode, setMode } = useTheme();
  const { preferences, update, reset } = usePreferences();
  const [section, setSection] = useState<Section>("My Account");
  const [message, setMessage] = useState("");
  const [resetDisplayOpen, setResetDisplayOpen] = useState(false);
  const name = typeof user?.user_metadata?.full_name === "string" ? user.user_metadata.full_name : null;
  const resetPassword = async () => {
    if (!email || !supabase) return;
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` });
    setMessage(error ? operationError(error, "request a password reset") : "Password reset email requested. Follow the instructions sent to your registered address.");
  };
  return <div className="mx-auto max-w-6xl space-y-5 ui-fade-in-up">
    <header><h1 className="text-2xl font-semibold text-slate-900">Settings</h1><p className={muted}>Manage your account and application preferences.</p></header>
    <div className="grid gap-4 md:grid-cols-[210px_minmax(0,1fr)]">
      <nav aria-label="Settings sections" className={`${card} h-fit !p-2`}>{sections.map(({ name: item, icon: Icon }) => <button key={item} type="button" onClick={() => setSection(item)} className={`flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${section === item ? "bg-brand-50 font-semibold text-brand-700" : "text-slate-600 hover:bg-slate-50"}`}><Icon className="h-4 w-4" />{item}</button>)}</nav>
      <div key={section} className={`${card} min-h-[360px] ui-fade-in-up`}>
        {section === "My Account" && <div className="space-y-5"><div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 font-semibold text-brand-700">{(name || email || "?").slice(0,2).toUpperCase()}</div><div><h2 className="font-semibold text-slate-900">{name || "My Account"}</h2><p className={muted}>{email || "Email unavailable"}</p></div></div><div className="grid gap-3 sm:grid-cols-2">{[["Role",role],["Workspace",workspace],["HR scope",hrScope]].filter(([,value])=>value).map(([label,value])=><div key={label} className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-500">{label}</p><p className="font-medium text-slate-800">{value}</p></div>)}</div><section className="border-t border-slate-200 pt-4"><h3 className="font-semibold text-slate-900">Security</h3><p className={`${muted} mt-1`}>A reset link will be sent to your registered email address.</p><div className="mt-3 flex flex-wrap gap-2"><button className={button} onClick={() => void resetPassword()} disabled={!email}><Mail className="mr-1 inline h-4 w-4" />Reset password</button><button className={button} onClick={() => void signOut()}><LogOut className="mr-1 inline h-4 w-4" />Sign Out</button></div>{message && <p role="status" className="mt-2 text-sm text-slate-600">{message}</p>}</section></div>}
        {section === "Appearance" && <div className="space-y-6"><section><h2 className="font-semibold text-slate-900">Color Theme</h2><div className="mt-3 grid gap-2 sm:grid-cols-3">{([ ["light","Light",Sun],["dark","Dark",Moon],["system","System",Laptop] ] as const).map(([value,label,Icon])=><button key={value} onClick={()=>setMode(value as ThemeMode)} aria-pressed={mode===value} className={`rounded-xl border p-3 text-left transition-colors ${mode===value?"border-brand-500 bg-brand-50":"border-slate-200 hover:border-brand-300"}`}><div className={`mb-2 flex h-14 items-start gap-1 rounded-lg border p-2 ${value==="dark"?"border-slate-600 bg-slate-900":"border-slate-200 bg-slate-50"}`}><span className="h-2 w-4 rounded bg-blue-500"/><span className={`h-2 w-8 rounded ${value==="dark"?"bg-slate-600":"bg-slate-200"}`}/></div><span className="flex items-center gap-2 text-sm font-medium text-slate-800"><Icon className="h-4 w-4"/>{label}</span></button>)}</div></section><section><h2 className="font-semibold text-slate-900">Sidebar Behavior</h2><div className="mt-3 flex flex-wrap gap-2">{(["expanded","collapsed","hover"] as const).map(value=><button key={value} aria-pressed={preferences.sidebar===value} onClick={()=>update({sidebar:value})} className={`${button} ${preferences.sidebar===value?"!border-brand-500 !bg-brand-50 !text-brand-700":""}`}><PanelLeft className="mr-1 inline h-4 w-4"/>{value==="hover"?"Expand on hover":value[0].toUpperCase()+value.slice(1)}</button>)}</div></section><section className="flex items-center justify-between gap-3 border-t border-slate-200 pt-4"><div><h2 className="font-semibold text-slate-900">Interface Animations</h2><p className={muted}>Decorative page and transition effects.</p></div><button role="switch" aria-checked={preferences.animations} aria-label="Enable Interface Animations" onClick={()=>update({animations:!preferences.animations})} className={`h-6 w-11 rounded-full p-0.5 transition-colors ${preferences.animations?"bg-brand-600":"bg-slate-300"}`}><span className={`block h-5 w-5 rounded-full bg-white transition-transform ${preferences.animations?"translate-x-5":""}`}/></button></section></div>}
        {section === "Display" && <div className="space-y-5"><h2 className="font-semibold text-slate-900">Display</h2>{([["Default Rows Per Page","rows",[[10,"10"],[25,"25"],[50,"50"]]],["Date Format","dateFormat",[["short","Nov. 28, 2026"],["numeric","11/28/2026"],["day-first","28 Nov 2026"]]],["Time Format","timeFormat",[["12","12-hour: 8:00 AM"],["24","24-hour: 08:00"]]]] as const).map(([label,key,options])=><label key={key} className="block text-sm font-medium text-slate-700">{label}<select className="mt-1 block h-9 w-full max-w-xs rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-800" value={preferences[key]} onChange={event=>update({[key]:key==="rows"?Number(event.target.value):event.target.value} as Partial<Preferences>)}>{options.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>)}<div><p className="text-sm font-medium text-slate-700">Time Zone</p><p className={muted}>Asia/Manila (UTC+8)</p></div><button className={button} onClick={() => setResetDisplayOpen(true)}><RotateCcw className="mr-1 inline h-4 w-4"/>Reset to Defaults</button></div>}
        {section === "About" && <div className="space-y-5">
          <div className="flex items-center gap-3"><WattsIcon className="h-11 w-11"/><div><h2 className="text-lg font-semibold text-slate-900">WATTS APP</h2><p className="text-xs uppercase tracking-wide text-slate-500">HR Attendance System</p></div></div>
          <p className={`${muted} leading-relaxed`}>An internal HR attendance and employee-management platform for APP Electric Corporation. It helps authorized HR and Admin users manage attendance operations across APP and WAIS employees.</p>
          <section className="border-t border-slate-200 pt-4"><h3 className="flex items-center gap-2 font-semibold text-slate-900"><ListChecks className="h-4 w-4 text-brand-600"/>System capabilities</h3><ul className="mt-2 grid list-inside list-disc gap-1 text-sm text-slate-600 sm:grid-cols-2"><li>Employee records and attendance</li><li>Late, undertime and absence records</li><li>Leave and approvals</li><li>Exemptions and suspension</li><li>Service and Paid Rest</li><li>Attendance history and reporting</li></ul></section>
          <section className="border-t border-slate-200 pt-4"><h3 className="flex items-center gap-2 font-semibold text-slate-900"><ShieldCheck className="h-4 w-4 text-brand-600"/>Privacy and confidentiality</h3><p className={`${muted} mt-2 leading-relaxed`}>WATTS APP processes employee identity, attendance, absence, leave, exemption and approval information for attendance administration. Access is limited to authorized HR and Admin users. This application is intended for internal APP Electric Corporation use.</p></section>
          <section className="border-t border-slate-200 pt-4"><h3 className="flex items-center gap-2 font-semibold text-slate-900"><Headset className="h-4 w-4 text-brand-600"/>Creator and support</h3><p className={`${muted} mt-2`}>Created and developed by Nathaniel for APP Electric Corporation.</p><p className={`${muted} mt-1`}>For system concerns, feature requests, privacy questions or technical support, contact the WATTS APP system administrator.</p></section>
          <p className="border-t border-slate-200 pt-4 text-xs text-slate-500">© 2026 APP Electric Corporation</p>
        </div>}
      </div>
    </div>
    <ConfirmModal open={resetDisplayOpen} title="Reset Display Preferences?" tone="warning"
      description="Your appearance and display preferences will return to their defaults. You can change them again in Settings."
      confirmLabel="Reset Preferences" onConfirm={() => { reset(); setMode("light"); setResetDisplayOpen(false); }} onCancel={() => setResetDisplayOpen(false)}/>
  </div>;
}
