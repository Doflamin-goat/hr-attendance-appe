import { useEffect, useState } from "react";
import { Navigate } from "react-router";
import {
  LogIn,
  Clock,
  BarChart3,
  Eye,
  EyeOff,
  Check,
  ArrowUpRight,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { Button, Input, Select, AlertMessage, ThemeToggle } from "../components/ui";
import { LOGIN_ACCOUNTS } from "../utils/loginAccounts";
import { WattsIcon } from "../components/branding/WattsIcon";
import { AppFooter } from "../components/layout/AppFooter";
import "./login-page.css";

const REMEMBER_ACCOUNT_KEY = "timecore.rememberedAccount";
const DEFAULT_ACCOUNT = "app@attendance.local";


function readRememberedAccount(): string | null {
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage.getItem(REMEMBER_ACCOUNT_KEY);
  } catch {
    return null;
  }
}

function writeRememberedAccount(value: string | null) {
  if (typeof window === "undefined") return;

  try {
    if (value === null) {
      window.localStorage.removeItem(REMEMBER_ACCOUNT_KEY);
    } else {
      window.localStorage.setItem(REMEMBER_ACCOUNT_KEY, value);
    }
  } catch {
    // Ignore localStorage errors.
  }
}

export default function LoginPage() {
  const { signIn, user, loading, configError } = useAuth();
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const initialRemembered = readRememberedAccount();
  const [email, setEmail] = useState(initialRemembered ?? DEFAULT_ACCOUNT);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(initialRemembered !== null);
  const [errorText, setErrorText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (rememberMe) {
      writeRememberedAccount(email);
    } else {
      writeRememberedAccount(null);
    }
  }, [rememberMe, email]);

  if (!loading && user) {
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorText("");
    setIsSubmitting(true);

    const result = await signIn(email, password);

    if (!result.success) {
      setErrorText("Sign-in failed. Check the selected account and password, then try again.");
    }

    setIsSubmitting(false);
  }

  return (<>
    <main className={`login-page min-h-screen ${isDark ? "dark" : ""}`}>
      <div className="absolute right-4 top-4 z-30 sm:right-6 sm:top-6"><ThemeToggle /></div>
      <div className="relative z-10 grid min-h-screen lg:grid-cols-[45fr_55fr]">
        <section className="login-brand-panel relative flex min-h-[42vh] flex-col justify-between overflow-hidden px-7 pb-8 pt-7 text-white sm:px-10 lg:min-h-screen lg:px-14 lg:py-10 xl:px-20">
          <div aria-hidden="true" className="login-grid absolute inset-0" />
          <div aria-hidden="true" className="login-orbit absolute -right-20 top-20 h-[32rem] w-[32rem] rounded-full border border-white/10" />
          <div aria-hidden="true" className="login-orbit login-orbit-delay absolute -right-4 top-36 h-[26rem] w-[26rem] rounded-full border border-white/[0.07]" />
          <div className="relative z-10 flex items-center gap-3">
            <WattsIcon className="h-11 w-11" />
            <div><p className="text-sm font-bold tracking-wide">WATTS APP</p><p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/65">HR Attendance System</p></div>
          </div>
          <div className="relative z-10 mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center py-8 lg:py-12">
            <div className="max-w-xl login-form-enter">
              <p className="mb-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-white/80">People operations, made clearer</p>
              <h1 className="max-w-lg text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl xl:text-[58px]">Empowering people.<br/><span className="text-blue-300">Simplifying work.</span></h1>
              <p className="mt-5 max-w-lg text-sm leading-6 text-white/85 sm:text-base">A reliable workspace for attendance, employee records, and everyday HR operations.</p>
            </div>
            <div className="login-illustration relative mt-8 hidden h-[19rem] w-full max-w-xl items-center justify-center sm:flex lg:mt-12" aria-hidden="true">
              <svg className="absolute inset-0 h-full w-full" viewBox="0 0 620 300" fill="none"><ellipse className="login-orbit-path" cx="310" cy="150" rx="276" ry="112" stroke="rgba(147,197,253,.22)" strokeDasharray="3 8"/><ellipse className="login-orbit-path login-orbit-path-delay" cx="310" cy="150" rx="225" ry="90" stroke="rgba(255,255,255,.12)"/><circle cx="38" cy="148" r="4" fill="#93C5FD"/><circle cx="562" cy="148" r="4" fill="#BFDBFE"/></svg>
              <div className="login-float relative z-10 w-[min(76%,22rem)] rounded-2xl border border-white/15 bg-[#132541]/90 p-5 shadow-xl shadow-black/20 backdrop-blur-sm">
                <div className="flex items-center justify-between"><div><p className="text-xs font-medium text-white/65">WORKFORCE OVERVIEW</p><p className="mt-1 text-base font-semibold text-white">Attendance dashboard</p></div><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-400/15 text-blue-200"><BarChart3 size={18}/></span></div>
                <div className="mt-5 grid grid-cols-3 gap-2"><div className="rounded-lg bg-white/[0.06] p-3"><p className="text-[10px] text-white/60">Attendance</p><p className="mt-1 flex items-center gap-1 text-xs font-medium text-white"><span className="h-1.5 w-1.5 rounded-full bg-emerald-300"/>On track</p></div><div className="rounded-lg bg-white/[0.06] p-3"><p className="text-[10px] text-white/60">HR workflow</p><p className="mt-1 text-xs font-medium text-white">Organized</p></div><div className="rounded-lg bg-white/[0.06] p-3"><p className="text-[10px] text-white/60">Reports</p><p className="mt-1 text-xs font-medium text-white">Ready to view</p></div></div>
                <div className="mt-5 flex h-16 items-end gap-2 rounded-lg bg-white/[0.035] px-3 pt-3">{[32,48,39,60,52,76,66,90,73,100,82,94].map((height,index)=><span key={index} className="w-full rounded-t-sm bg-gradient-to-t from-blue-600/70 to-sky-300/80" style={{height:`${height}%`}}/>)}</div>
              </div>
              <div className="login-float login-float-delay absolute left-0 top-8 z-20 flex items-center gap-2 rounded-xl border border-white/15 bg-[#182d4c]/95 px-3 py-2.5 shadow-lg shadow-black/20"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-400/15 text-blue-200"><Clock size={16}/></span><span><span className="block text-[10px] text-white/60">Daily attendance</span><span className="block text-xs font-medium text-white">Records in one place</span></span></div>
              <div className="login-float login-float-slow absolute bottom-6 right-0 z-20 flex items-center gap-2 rounded-xl border border-white/15 bg-[#182d4c]/95 px-3 py-2.5 shadow-lg shadow-black/20"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-300/10 text-emerald-200"><Check size={16}/></span><span><span className="block text-[10px] text-white/60">HR workflows</span><span className="block text-xs font-medium text-white">Clear and connected</span></span><ArrowUpRight size={14} className="ml-2 text-white/60"/></div>
            </div>
          </div>
          <p className="relative z-10 hidden text-[11px] text-white/60 lg:block">A clearer view of the work that keeps teams moving.</p>
        </section>

        <section className="login-form-panel relative flex min-h-[58vh] items-center justify-center px-5 py-14 sm:px-10 lg:min-h-screen lg:px-14 xl:px-20">
          <div className="w-full max-w-md login-form-enter">
            <div className="mb-8 lg:hidden"><div className="flex items-center gap-3"><WattsIcon className="h-10 w-10"/><div><p className="text-sm font-bold text-slate-900">WATTS APP</p><p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">HR Attendance System</p></div></div></div>
            <div className="mb-7"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-700">Welcome back</p><h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Sign in to your workspace</h2><p className="mt-2 text-sm leading-6 text-slate-600">Select your assigned account and enter its password.</p></div>
            <div className={`rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-colors duration-200 dark:border-border dark:bg-surface sm:p-8 ${errorText ? "login-invalid" : ""}`}>
              {configError && <div className="mb-5"><AlertMessage tone="warning" title="Configuration warning" message={configError}/></div>}
              <form onSubmit={handleSubmit} className="space-y-5">
                <Select label="Sign in as" required value={email} onChange={(e) => setEmail(e.target.value)}>{LOGIN_ACCOUNTS.map((account) => <option key={account.email} value={account.email}>{account.label}</option>)}</Select>
                <div className="relative"><Input label="Password" required type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter password" autoComplete="current-password" className="pr-11"/><button type="button" onClick={() => setShowPassword(value => !value)} className="absolute right-3 top-8 rounded-md p-1 text-slate-500 transition-colors hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div>
                <div className="flex flex-col gap-3 border-t border-slate-100 pt-4 dark:border-border sm:flex-row sm:items-center sm:justify-between"><label className="inline-flex cursor-pointer select-none items-center gap-2"><input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-700 accent-brand-700 focus:ring-2 focus:ring-brand-500"/><span className="text-xs text-slate-700">Remember me</span></label><span className="text-right text-[11px] leading-4 text-slate-500">Saves only the account,<br className="hidden sm:block"/> not your password</span></div>
                {errorText && <div className="login-error-enter"><AlertMessage tone="error" message={errorText}/></div>}
                <Button type="submit" variant="primary" size="lg" fullWidth disabled={isSubmitting || !!configError} leftIcon={<LogIn className="h-4 w-4"/>} className="mt-1 shadow-sm">{isSubmitting ? "Signing in..." : "Sign In"}</Button>
                <p className="pt-1 text-center text-xs text-slate-600">Need access? <span className="font-semibold text-brand-700">Contact IT Administrator</span></p>
              </form>
            </div>
            <p className="mt-6 text-center text-[11px] text-slate-500">&copy; 2026 App Electric Corporation</p>
          </div>
        </section>
      </div>
    </main>
    <AppFooter />
  </>);
}
