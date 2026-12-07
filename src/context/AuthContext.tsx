import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase, supabaseConfigError } from "../lib/supabase";
import { clearEmployeePhotoCache } from "../services/employeeService";

export type Workspace = "APP" | "WAIS";
export type AdminOffice = "all" | Workspace;
export type HrScope = "ITC" | "MAIN";
export type AppRole = "Admin" | "HR";

export interface AuthState {
  user: User | null;
  session: Session | null;
  loading: boolean;
  workspace: Workspace | null;
  hrScope: HrScope | null;
  role: AppRole | null;
  adminWorkspaces: Workspace[];
  adminOffice: AdminOffice;
  setAdminOffice: (office: AdminOffice) => void;
  email: string | null;
  configError: string;
  signIn: (
    email: string,
    password: string
  ) => Promise<{ success: boolean; message: string }>;
  signOut: () => Promise<void>;
}

import { AuthContext } from "./AuthContextValue";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [hrScope, setHrScope] = useState<HrScope | null>(null);
  const [role, setRole] = useState<AppRole | null>(null);
  const [adminWorkspaces, setAdminWorkspaces] = useState<Workspace[]>([]);
  const [adminOffice, setAdminOffice] = useState<AdminOffice>("all");
  const [email, setEmail] = useState<string | null>(null);
  const photoCacheScope = useRef<string | null>(null);

  useEffect(() => {
    const scope = user && workspace ? `${user.id}:${workspace}:${hrScope ?? ""}` : null;
    if (photoCacheScope.current === scope) return;
    const hadAuthorizedScope = photoCacheScope.current !== null;
    photoCacheScope.current = scope;
    if (hadAuthorizedScope) clearEmployeePhotoCache();
  }, [user, workspace, hrScope]);

  async function loadProfile(authUser: User | null) {
    if (!authUser || !supabase) {
      setWorkspace(null);
      setHrScope(null);
      setRole(null);
      setAdminWorkspaces([]);
      setAdminOffice("all");
      setEmail(authUser?.email ?? null);
      return;
    }

    const { data, error } = await supabase
      .from("profiles")
      .select("email, workspace, role")
      .eq("id", authUser.id)
      .single();

    if (error || !data) {
      setWorkspace(null);
      setRole(null);
      setAdminWorkspaces([]);
      setAdminOffice("all");
      setEmail(authUser.email ?? null);
      return;
    }

    setWorkspace(data.workspace as Workspace);
    setHrScope(data.workspace === "WAIS" ? "MAIN" : "ITC");
    setRole(data.role === "Admin" || data.role === "HR" ? data.role : null);
    if (data.role === "Admin") {
      // The profile office keeps existing Admin accounts working before and after 081.
      // Additional offices are exposed only by explicit server-side memberships.
      const own = data.workspace === "APP" || data.workspace === "WAIS" ? [data.workspace as Workspace] : [];
      const { data: memberships } = await supabase.from("admin_workspace_memberships")
        .select("workspace,hr_scope").eq("user_id", authUser.id);
      const offices = [...new Set([...own, ...(memberships ?? [])
        .filter((m) => (m.workspace === "APP" && m.hr_scope === "ITC") || (m.workspace === "WAIS" && m.hr_scope === "MAIN"))
        .map((m) => m.workspace as Workspace)])];
      setAdminWorkspaces(offices);
      setAdminOffice(offices.length > 1 ? "all" : offices[0] ?? "all");
    } else {
      setAdminWorkspaces([]);
      setAdminOffice("all");
    }
    setEmail(data.email ?? authUser.email ?? null);
  }

  useEffect(() => {
    let mounted = true;

    async function bootstrap() {
      if (!supabase) {
        setLoading(false);
        return;
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!mounted) return;

      setSession(session);
      setUser(session?.user ?? null);
      await loadProfile(session?.user ?? null);
      setLoading(false);
    }

    void bootstrap();

    if (!supabase) {
      return () => {
        mounted = false;
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      void (async () => {
        setSession(session);
        setUser(session?.user ?? null);
        await loadProfile(session?.user ?? null);
        setLoading(false);
      })();
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function signIn(email: string, password: string) {
    if (!supabase) {
      return {
        success: false,
        message: supabaseConfigError,
      };
    }

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      return {
        success: false,
        message: error.message || "Login failed.",
      };
    }

    return {
      success: true,
      message: "Login successful.",
    };
  }

  async function signOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
  }

  const value = useMemo<AuthState>(
    () => ({
      user,
      session,
      loading,
      workspace,
      hrScope,
      role,
      adminWorkspaces,
      adminOffice,
      setAdminOffice,
      email,
      configError: supabaseConfigError,
      signIn,
      signOut,
    }),
    [user, session, loading, workspace, hrScope, role, adminWorkspaces, adminOffice, email]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
