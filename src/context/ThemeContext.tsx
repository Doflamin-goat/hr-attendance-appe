import { flushSync } from "react-dom";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type Theme = "light" | "dark";
export type ThemeMode = Theme | "system";

type ThemeContextValue = {
  theme: Theme;
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  setTheme: (theme: Theme) => void;
  toggleTheme: (origin?: { x: number; y: number }) => void;
};

const STORAGE_KEY = "timecore.theme";
const MODE_KEY = "timecore.theme.mode";
const rootAnimationsDisabled = () => document.documentElement.classList.contains("ui-animations-off");
function readMode(): ThemeMode { try { const value = window.localStorage.getItem(MODE_KEY); return value === "system" || value === "light" || value === "dark" ? value : readStoredTheme(); } catch { return "light"; } }
const systemTheme = (): Theme => window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function readStoredTheme(): Theme {
  if (typeof window === "undefined") return "light";
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // Ignore localStorage errors (privacy mode, etc.)
  }
  return "light";
}

function applyThemeClass(theme: Theme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (theme === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => readMode());
  const [theme, setThemeState] = useState<Theme>(() => { const initial = readMode(); return initial === "system" ? systemTheme() : initial; });

  const previousTheme = useRef(theme);
  const currentTheme = useRef(theme);
  const requestedTheme = useRef(theme);
  const activeTransition = useRef<{ transition: ViewTransition; animation?: Animation } | null>(null);
  const pendingTheme = useRef<Theme | null>(null);
  const pendingOrigin = useRef<{ x: number; y: number } | null>(null);
  const startTransitionRef = useRef<(next: Theme, origin: { x: number; y: number }) => void>(() => {});

  useLayoutEffect(() => {
    const root = document.documentElement;
    const changed = previousTheme.current !== theme;
    if (changed && !root.classList.contains("theme-revealing")) root.classList.add("theme-switching");
    applyThemeClass(theme);
    previousTheme.current = theme;
    currentTheme.current = theme;
    if (!changed) return;
    const timer = window.setTimeout(() => root.classList.remove("theme-switching"), 250);
    return () => { window.clearTimeout(timer); root.classList.remove("theme-switching"); };
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Ignore localStorage errors
    }
  }, [theme]);

  useEffect(() => {
    if (mode !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => { currentTheme.current = systemTheme(); setThemeState(currentTheme.current); };
    update(); media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [mode]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try { window.localStorage.setItem(MODE_KEY, next); } catch { /* Session-only mode. */ }
    const resolved = next === "system" ? systemTheme() : next;
    requestedTheme.current = resolved;
    currentTheme.current = resolved;
    setThemeState(resolved);
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setModeState(next);
    try { window.localStorage.setItem(MODE_KEY, next); } catch { /* Session-only mode. */ }
    requestedTheme.current = next;
    if (activeTransition.current) {
      pendingTheme.current = next;
      pendingOrigin.current = null;
      activeTransition.current.animation?.cancel();
      activeTransition.current.transition.skipTransition();
      return;
    }
    currentTheme.current = next;
    setThemeState(next);
  }, []);

  const startTransition = useCallback((next: Theme, origin: { x: number; y: number }) => {
    requestedTheme.current = next;
    const root = document.documentElement;
    root.classList.add("theme-revealing");

    let transition: ViewTransition;
    try {
      transition = document.startViewTransition(() => {
        flushSync(() => setThemeState(next));
      });
    } catch {
      root.classList.remove("theme-revealing");
      currentTheme.current = next;
      setThemeState(next);
      return;
    }

    const active = { transition, animation: undefined as Animation | undefined };
    activeTransition.current = active;

    void transition.ready.then(() => {
      if (activeTransition.current !== active) return;
      const { x, y } = origin;
      const radius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );
      active.animation = root.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${radius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 650,
          easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
          fill: "both",
          pseudoElement: "::view-transition-new(root)",
        },
      );
    }).catch(() => undefined);

    void transition.finished.catch(() => undefined).finally(() => {
      if (activeTransition.current !== active) return;
      active.animation?.cancel();
      activeTransition.current = null;
      root.classList.remove("theme-revealing", "theme-switching");

      const queuedTheme = pendingTheme.current;
      const queuedOrigin = pendingOrigin.current;
      pendingTheme.current = null;
      pendingOrigin.current = null;
      if (queuedTheme === null || queuedTheme === currentTheme.current) return;
      if (queuedOrigin && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        startTransitionRef.current(queuedTheme, queuedOrigin);
      } else {
        requestedTheme.current = queuedTheme;
        currentTheme.current = queuedTheme;
        setThemeState(queuedTheme);
      }
    });
  }, []);

  useEffect(() => { startTransitionRef.current = startTransition; }, [startTransition]);

  const toggleTheme = useCallback((origin?: { x: number; y: number }) => {
    const next = (pendingTheme.current ?? requestedTheme.current) === "dark" ? "light" : "dark";
    setModeState(next);
    try { window.localStorage.setItem(MODE_KEY, next); } catch { /* Session-only mode. */ }
    requestedTheme.current = next;
    const active = activeTransition.current;
    if (active) {
      pendingTheme.current = next;
      pendingOrigin.current = origin ?? null;
      active.animation?.cancel();
      active.transition.skipTransition();
      return;
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!origin || reducedMotion || rootAnimationsDisabled() || !document.startViewTransition) {
      currentTheme.current = next;
      setThemeState(next);
      return;
    }
    startTransition(next, origin);
  }, [startTransition]);

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, mode, setMode, setTheme, toggleTheme }),
    [theme, mode, setMode, setTheme, toggleTheme]
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}
