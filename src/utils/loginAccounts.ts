export type LoginAccount = {
  email: string;
  label: "APP HR" | "ADMIN" | "WAIS HR";
  role: "HR" | "Admin";
  workspace: "APP" | "WAIS";
};

export const LOGIN_ACCOUNTS: LoginAccount[] = [
  { email: "app.admin@attendance.local", label: "ADMIN", role: "Admin", workspace: "APP" },
  { email: "app@attendance.local", label: "APP HR", role: "HR", workspace: "APP" },
  { email: "wais@attendance.local", label: "WAIS HR", role: "HR", workspace: "WAIS" },
];

export function resolveLoginAccount(rememberedEmail: string | null): string {
  // A previously remembered WAIS Admin selection now opens the single Admin option.
  if (rememberedEmail === "wais.admin@attendance.local") return "app.admin@attendance.local";
  return LOGIN_ACCOUNTS.find((account) => account.email === rememberedEmail)?.email ?? "app@attendance.local";
}
