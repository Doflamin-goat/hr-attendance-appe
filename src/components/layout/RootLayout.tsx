import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  LayoutDashboard,
  Clock,
  ShieldCheck,
  UserX,
  UserRoundX,
  Timer,
  Bell,
  Users,
  CheckCheck,
  CalendarRange,
  CalendarDays,
  LogOut,
  Menu,
  X,
  ChevronRight,
  Trash2,
  ClipboardCheck,
  Palmtree,
  ListChecks,
  BriefcaseBusiness,
  PanelLeft,
  Check,
  Building2,
  Settings2,
} from "lucide-react";
import { Link, Outlet, useLocation } from "react-router";
import { useAttendance } from "../../context/useAttendance";
import { useAuth } from "../../context/useAuth";
import { ThemeToggle } from "../ui";
import { loadAttendanceNotifications, type AttendanceNotification } from "../../services/notificationService";
import { WattsIcon } from "../branding/WattsIcon";
import { approvalNotificationSeenId, hasNewUnreadNotification, notificationBadgeLabel, notificationSeenKey, readSeenNotificationIds, saveSeenNotificationIds, unseenNotificationIds } from "../../utils/notificationAnimation";
import { featureReleases, type NewFeatureId } from "../../config/featureReleases";
import { badgeEligibleToday, firstSeenBadge, millisecondsUntilBadgeExpiry } from "../../utils/newFeatureBadges";
import { usePreferences } from "../../context/usePreferences";

type NavItem = {
  name: string;
  href: string;
  icon: typeof LayoutDashboard;
  roles?: ("Admin" | "HR")[];
  mainOnly?: boolean;
  feature?: NewFeatureId;
};

const navigation: NavItem[] = [
  { name: "Dashboard", href: "/", icon: LayoutDashboard },
  { name: "Employees", href: "/employees", icon: Users },
  { name: "Calendar", href: "/calendar", icon: CalendarDays, roles: ["Admin", "HR"], feature: "calendar" },
  { name: "Attendance Records", href: "/attendance-records", icon: ListChecks, roles: ["Admin", "HR"], mainOnly: true },
  { name: "Late Records", href: "/lates", icon: Clock, roles: ["Admin", "HR"] },
  { name: "Undertime", href: "/undertime", icon: Timer, roles: ["HR"] },
  { name: "Half-Day", href: "/half-day", icon: CalendarRange, roles: ["HR"] },
  { name: "Absences", href: "/absences", icon: UserX, roles: ["HR"] },
  { name: "Exemptions", href: "/exemptions", icon: ShieldCheck, roles: ["Admin", "HR"] },
  { name: "Suspension", href: "/suspension", icon: UserRoundX, roles: ["HR"], feature: "suspension" },
  { name: "Leave", href: "/leave", icon: Palmtree, roles: ["HR"] },
  { name: "Approvals", href: "/approvals", icon: ClipboardCheck, roles: ["Admin"] },
  { name: "Absence Records", href: "/absence-records", icon: UserX, roles: ["Admin"] },
  { name: "Service", href: "/service", icon: BriefcaseBusiness, roles: ["Admin", "HR"] },
  { name: "Departments", href: "/departments", icon: Building2, roles: ["Admin", "HR"], feature: "departments" },
  { name: "Settings", href: "/settings", icon: Settings2, roles: ["Admin", "HR"], feature: "settings" },
  { name: "Recycle Bin", href: "/recycle-bin", icon: Trash2, roles: ["HR"] },
];

const navigationGroups = [
  { label: "Overview", items: navigation.filter((item) => ["/", "/employees", "/calendar"].includes(item.href)) },
  { label: "Attendance Management", items: navigation.filter((item) => ["/lates", "/undertime", "/half-day", "/absences", "/exemptions", "/suspension", "/leave", "/attendance-records", "/approvals", "/absence-records"].includes(item.href)) },
  { label: "Service Management", items: navigation.filter((item) => item.href === "/service") },
  { label: "Organization", items: navigation.filter((item) => item.href === "/departments") },
  { label: "System", items: navigation.filter((item) => ["/settings", "/recycle-bin"].includes(item.href)) },
];

const hrNavigationGroups = [
  { label: "Overview", items: navigation.filter((item) => ["/", "/employees", "/calendar"].includes(item.href)) },
  { label: "Attendance Management", items: navigation.filter((item) => ["/attendance-records", "/lates", "/undertime", "/half-day", "/absences", "/exemptions", "/approvals", "/absence-records"].includes(item.href)) },
  { label: "HR Management", items: navigation.filter((item) => ["/leave", "/suspension"].includes(item.href)) },
  { label: "Service Management", items: navigation.filter((item) => item.href === "/service") },
  { label: "Organization", items: navigation.filter((item) => item.href === "/departments") },
  { label: "System", items: navigation.filter((item) => ["/settings", "/recycle-bin"].includes(item.href)) },
];

function NewFeatureBadge({ featureId, collapsed }: { featureId: NewFeatureId; collapsed: boolean }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const feature = featureReleases.find((item) => item.id === featureId)!;
  const storage = (() => { try { return window.localStorage; } catch { return null; } })();
  const [show, setShow] = useState(() => badgeEligibleToday(feature, userId, storage));
  useEffect(() => {
    const active = firstSeenBadge(feature, userId, true, storage);
    const update = () => setShow(active);
    update();
    if (!active || !userId) return;
    const timer = window.setTimeout(() => setShow(false), millisecondsUntilBadgeExpiry(feature, userId, storage));
    return () => window.clearTimeout(timer);
  }, [feature, userId, storage]);
  if (!show) return null;
  return collapsed
    ? <span aria-label={`${featureId} NEW`} title={`${featureId[0].toUpperCase()}${featureId.slice(1)} · NEW`} className="absolute right-2 top-1.5 h-1.5 w-1.5 rounded-full bg-brand-500" />
    : <span className="ml-auto shrink-0 rounded bg-brand-50 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-brand-700">NEW</span>;
}

const APP_SHELL_HEADER_HEIGHT = "h-14";
const SIDEBAR_MODE_KEY = "watts-sidebar-mode";
type SidebarMode = "expanded" | "collapsed" | "hover";

function readSidebarMode(): SidebarMode {
  if (typeof window === "undefined") return "hover";
  try {
    const saved = window.localStorage.getItem(SIDEBAR_MODE_KEY);
    return saved === "expanded" || saved === "collapsed" || saved === "hover" ? saved : "hover";
  } catch {
    return "hover";
  }
}

type SidebarContentProps = {
  pathname: string;
  workspace: string | null;
  role: "Admin" | "HR" | null;
  hrScope: "ITC" | "MAIN" | null;
  hasMainAccess: boolean;
  unifiedAdmin: boolean;
  trashCount: number;
  onSignOut: () => void;
  onNavigate?: () => void;
  collapsed?: boolean;
};

function SidebarContent({
  pathname,
  workspace,
  role,
  hrScope,
  hasMainAccess,
  unifiedAdmin,
  trashCount,
  onSignOut,
  onNavigate,
  collapsed = false,
}: SidebarContentProps) {
  const serviceSubmenuId = useId();
  const profileButtonRef = useRef<HTMLButtonElement>(null);
  const profilePopoverRef = useRef<HTMLDivElement>(null);
  const profileLogoutRef = useRef<HTMLButtonElement>(null);
  const [profilePopoverOpen, setProfilePopoverOpen] = useState(false);
  const [profilePopoverPosition, setProfilePopoverPosition] = useState({ top: 8, left: 72 });
  const onServiceRoute = pathname === "/service" || pathname.startsWith("/service/");
  const [isServiceOpen, setIsServiceOpen] = useState(onServiceRoute);
  const groups = hrScope === "MAIN" || (hrScope === "ITC" && role === "HR") ? hrNavigationGroups : navigationGroups;

  useLayoutEffect(() => {
    if (!profilePopoverOpen || !collapsed) return;
    const positionPopover = () => {
      const anchor = profileButtonRef.current?.getBoundingClientRect();
      const popover = profilePopoverRef.current?.getBoundingClientRect();
      if (!anchor || !popover) return;
      setProfilePopoverPosition({
        top: Math.max(8, Math.min(anchor.bottom - popover.height, window.innerHeight - popover.height - 8)),
        left: Math.max(8, Math.min(anchor.right + 8, window.innerWidth - popover.width - 8)),
      });
    };
    positionPopover();
    window.addEventListener("resize", positionPopover);
    window.addEventListener("scroll", positionPopover, true);
    return () => {
      window.removeEventListener("resize", positionPopover);
      window.removeEventListener("scroll", positionPopover, true);
    };
  }, [profilePopoverOpen, collapsed]);

  useEffect(() => {
    if (!profilePopoverOpen || !collapsed) return;
    const focusFrame = window.requestAnimationFrame(() => profileLogoutRef.current?.focus());
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!profileButtonRef.current?.contains(target) && !profilePopoverRef.current?.contains(target)) {
        setProfilePopoverOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setProfilePopoverOpen(false);
        profileButtonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [profilePopoverOpen, collapsed]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active && !collapsed) setProfilePopoverOpen(false); });
    return () => { active = false; };
  }, [collapsed]);

  return (
    <>
      <div className={`${APP_SHELL_HEADER_HEIGHT} flex items-center gap-3 border-b border-slate-200 px-3.5`}>
        <WattsIcon className="h-9 w-9 flex-none drop-shadow-sm" />
        <div aria-hidden={collapsed} className={`watts-sidebar-label min-w-0 overflow-hidden whitespace-nowrap ${collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-48 translate-x-0 opacity-100"}`}>
          <p className="text-[15px] font-bold text-slate-900 leading-tight">
            WATTS APP
          </p>
          <p className="text-[11px] text-slate-500 uppercase tracking-wide font-medium">
            HR Attendance
          </p>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3">
        <div className="space-y-4">
          {groups.map((group) => {
            const visibleItems = group.items.filter((item) => (!item.roles || (role && item.roles.includes(role))) && (!item.mainOnly || hasMainAccess) && !(role === "Admin" && item.href === "/attendance-records"));
            if (visibleItems.length === 0) return null;
            return <section key={group.label}>
              <p aria-hidden={collapsed} className={`watts-sidebar-heading overflow-hidden whitespace-nowrap px-4 text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-400 ${collapsed ? "max-h-0 opacity-0" : "mb-1.5 max-h-5 opacity-100"}`}>{group.label}</p>
              <ul className="space-y-0.5">{visibleItems.map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href;
            const showTrashBadge =
              item.href === "/recycle-bin" && trashCount > 0;

            if (item.href === "/service") {
              const serviceChildren = [
                { name: "Service Records", href: "/service", icon: ListChecks },
                { name: "Paid Rest", href: "/service/paid-rest", icon: CalendarRange },
              ];

              return (
                <li key={item.name}>
                  <button
                    type="button"
                    onClick={() => setIsServiceOpen((open) => !open)}
                    aria-expanded={isServiceOpen}
                    aria-controls={serviceSubmenuId}
                    aria-label={collapsed ? "Service" : undefined}
                    title={collapsed ? "Service" : undefined}
                    className={`watts-sidebar-link group relative flex min-h-9 w-full items-center rounded-lg px-4 py-2 text-left text-sm font-medium ${collapsed ? "gap-0" : "gap-3"} ${onServiceRoute ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
                  >
                    {onServiceRoute && <span className="absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-r bg-brand-600" />}
                    <BriefcaseBusiness className={`h-4 w-4 flex-none ${onServiceRoute ? "text-brand-700" : "text-slate-400 group-hover:text-slate-600"}`} />
                    <span aria-hidden={collapsed} className={`watts-sidebar-label overflow-hidden whitespace-nowrap ${collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-40 flex-1 translate-x-0 opacity-100"}`}>Service</span>
                    <ChevronRight aria-hidden="true" className={`watts-service-chevron h-3.5 w-3.5 flex-none ${isServiceOpen ? "rotate-90" : ""} ${collapsed ? "hidden" : "ml-auto"}`} />
                  </button>
                  <div id={serviceSubmenuId} className={`watts-service-submenu ${isServiceOpen ? "watts-service-submenu-open" : ""}`} inert={!isServiceOpen}>
                    <ul className={`watts-service-submenu-inner space-y-0.5 ${collapsed ? "" : "ml-3.5 border-l border-slate-200 px-2.5 py-0.5"}`}>
                      {serviceChildren.map((child) => {
                        const ChildIcon = child.icon;
                        const childActive = child.href === "/service"
                          ? pathname === "/service"
                          : pathname === child.href || pathname.startsWith(`${child.href}/`);
                        return <li key={child.href}>
                          <Link
                            to={child.href}
                            onClick={onNavigate}
                            title={collapsed ? child.name : undefined}
                            aria-label={collapsed ? child.name : undefined}
                            aria-current={childActive ? "page" : undefined}
                            className={`watts-sidebar-link group flex min-h-9 items-center rounded-lg py-2 text-sm font-medium ${collapsed ? "gap-0 px-4" : "gap-3 px-2.5"} ${childActive ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
                          >
                            <ChildIcon className={`h-4 w-4 flex-none ${childActive ? "text-brand-700" : "text-slate-400 group-hover:text-slate-600"}`} />
                            <span aria-hidden={collapsed} className={`watts-sidebar-label overflow-hidden whitespace-nowrap ${collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-40 translate-x-0 opacity-100"}`}>{child.name}</span>
                          </Link>
                        </li>;
                      })}
                    </ul>
                  </div>
                </li>
              );
            }

            return (
              <li key={item.name}>
                <Link
                  to={item.href}
                  onClick={onNavigate}
                  title={collapsed ? item.name : undefined}
                  aria-label={collapsed ? item.name : undefined}
                  className={`watts-sidebar-link group relative flex min-h-9 items-center rounded-lg px-4 py-2 text-sm font-medium ${collapsed ? "gap-0" : "gap-3"} ${
                    isActive
                      ? "bg-brand-50 text-brand-700"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {isActive && (
                    <span className="absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-r bg-brand-600" />
                  )}
                  <Icon
                    className={`h-4 w-4 flex-none ${
                      isActive
                        ? "text-brand-700"
                        : "text-slate-400 group-hover:text-slate-600"
                    }`}
                  />
                  <span aria-hidden={collapsed} className={`watts-sidebar-label overflow-hidden whitespace-nowrap ${collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-40 flex-1 translate-x-0 opacity-100"}`}>{item.name}</span>
                  {item.feature && <NewFeatureBadge featureId={item.feature} collapsed={collapsed} />}
                  {showTrashBadge && (
                    <span
                      className={`${collapsed ? "absolute right-0 top-0" : "ml-auto"} inline-flex h-4 min-w-[18px] items-center justify-center rounded-full bg-slate-200 px-1.5 text-[10px] font-semibold text-slate-700`}
                      aria-label={`${trashCount} items in Trash`}
                    >
                      {trashCount > 99 ? "99+" : trashCount}
                    </span>
                  )}
                </Link>
              </li>
            );
              })}</ul>
            </section>;
          })}
        </div>
      </nav>

      <div className={`border-t border-slate-200 ${collapsed ? "p-2" : "p-3"}`}>
        {collapsed ? <div className="flex justify-center">
          <button
            ref={profileButtonRef}
            type="button"
            onClick={() => setProfilePopoverOpen((open) => !open)}
            className={`flex h-9 w-9 flex-none aspect-square shrink-0 items-center justify-center overflow-hidden whitespace-nowrap rounded-full border border-brand-100 bg-brand-50 font-bold leading-none text-brand-700 transition hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${role === "Admin" ? "text-[9px]" : "text-xs"}`}
            aria-label={`${unifiedAdmin ? "All HR Offices" : workspace === "WAIS" ? "Main Office" : workspace === "APP" ? "ITC Plant" : "No workspace"}, ${role ? `${role} access` : "Signed in"}`}
            aria-haspopup="menu"
            aria-expanded={profilePopoverOpen}
            title={`${unifiedAdmin ? "All HR Offices" : workspace === "WAIS" ? "Main Office" : workspace === "APP" ? "ITC Plant" : "No workspace"} profile`}
          >
            {role ?? "?"}
          </button>
          {profilePopoverOpen && createPortal(<div
            ref={profilePopoverRef}
            role="menu"
            aria-label="Profile and account actions"
            style={{ top: profilePopoverPosition.top, left: profilePopoverPosition.left }}
            className="fixed z-[70] w-56 rounded-xl border border-slate-200 bg-white p-3 text-slate-900 shadow-xl dark:border-border dark:bg-surface"
          >
            <div className="px-2 py-1">
              <p className="truncate text-sm font-semibold">{unifiedAdmin ? "All HR Offices" : workspace === "WAIS" ? "Main Office" : workspace === "APP" ? "ITC Plant" : "No workspace"}</p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{role ? `${role} access` : "Signed in"}</p>
            </div>
            <div className="my-2 border-t border-slate-200 dark:border-border" />
            <button
              ref={profileLogoutRef}
              type="button"
              role="menuitem"
              onClick={() => { setProfilePopoverOpen(false); onSignOut(); }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:hover:bg-surface-muted"
            >
              <LogOut className="h-4 w-4" />
              Logout
            </button>
          </div>, document.body)}
        </div> : <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-brand-100 bg-brand-50 font-bold leading-none text-brand-700 ${role === "Admin" ? "text-[9px] tracking-tight" : "text-xs"}`}>
            {role ?? "?"}
          </div>
          <div className="watts-sidebar-label min-w-0 flex-1 overflow-hidden whitespace-nowrap">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {unifiedAdmin ? "All HR Offices" : workspace === "WAIS" ? "Main Office" : workspace === "APP" ? "ITC Plant" : "No workspace"}
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              {role ? `${role} access` : "Signed in"}
            </p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="shrink-0 text-slate-400 transition-colors hover:text-danger-700"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>}
      </div>
    </>
  );
}

export function RootLayout() {
  const { preferences, update: updatePreferences } = usePreferences();
  const location = useLocation();
  const {
    memoAlerts,
    notificationDataIdentity,
    markAllMemoAlertsAsRead,
    deletedAttendanceCount,
    loadDeletedAttendanceData,
    loading: attendanceLoading,
    exemptions,
  } = useAttendance();

  const { user, workspace, hrScope, role, adminWorkspaces, adminOffice, signOut } = useAuth();
  const notificationOffices = useMemo(() => role === "Admin" && adminWorkspaces.length > 1 ? adminWorkspaces : workspace ? [workspace] : [], [role, adminWorkspaces, workspace]);
  const notificationOfficeKey = notificationOffices.join("+");
  const [attendanceNotifications, setAttendanceNotifications] = useState<AttendanceNotification[]>([]);
  const [loadedNotificationScope, setLoadedNotificationScope] = useState<string | null>(null);
  const notificationScope = user && role && notificationOfficeKey ? notificationSeenKey(user.id, notificationOfficeKey, role) : null;
  const memoReady = Boolean(user && workspace && notificationDataIdentity === `${user.id}:${workspace}`);
  const scopedMemoAlerts = useMemo(() => memoReady ? memoAlerts : [], [memoReady, memoAlerts]);
  const [seenOverride, setSeenOverride] = useState<{ scope: string; ids: Set<string> } | null>(null);
  const seenIds = useMemo(() => {
    if (!notificationScope) return new Set<string>();
    if (seenOverride?.scope === notificationScope) return seenOverride.ids;
    try { return readSeenNotificationIds(window.localStorage, notificationScope); }
    catch { return new Set<string>(); }
  }, [notificationScope, seenOverride]);
  const scopedAttendanceNotifications = useMemo(
    () => loadedNotificationScope === notificationScope ? attendanceNotifications : [],
    [attendanceNotifications, loadedNotificationScope, notificationScope],
  );

  useEffect(() => {
    if (!role || !workspace) {
      setAttendanceNotifications([]);
      setLoadedNotificationScope(null);
      return;
    }
    let active = true;
    let requestVersion = 0;
    const refresh = () => {
      const version = ++requestVersion;
      void loadAttendanceNotifications(role, notificationOffices).then((notifications) => {
        if (!active || version !== requestVersion) return;
        setAttendanceNotifications(notifications);
        setLoadedNotificationScope(notificationSeenKey(user?.id ?? "", notificationOfficeKey, role));
      }).catch(() => {
        // Keep the last successful snapshot so a retry cannot appear newly unread.
      });
    };
    refresh();
    window.addEventListener("attendance-notifications-changed", refresh);
    return () => {
      active = false;
      window.removeEventListener("attendance-notifications-changed", refresh);
    };
  }, [role, workspace, notificationOfficeKey, notificationOffices, user?.id, exemptions]);
  const [isBellOpen, setIsBellOpen] = useState(false);
  const [isBellMounted, setIsBellMounted] = useState(false);
  const [isBellVisible, setIsBellVisible] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>(() => preferences.sidebar || readSidebarMode());
  useEffect(() => { setSidebarMode(preferences.sidebar); }, [preferences.sidebar]);
  const [isModeMenuOpen, setIsModeMenuOpen] = useState(false);
  const [isDesktopSidebarExpanded, setIsDesktopSidebarExpanded] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const modeButtonRef = useRef<HTMLButtonElement>(null);
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const bellIconRef = useRef<SVGSVGElement>(null);
  const badgeRef = useRef<HTMLSpanElement>(null);
  const previousUnreadRef = useRef<{ scope: string; ids: Set<string> } | null>(null);
  const previousBadgeCountRef = useRef<number | null>(null);
  const pendingSeenOnLoadRef = useRef<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const collapseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unreadNotificationIds = useMemo(() => [
    ...scopedMemoAlerts.filter((alert) => !alert.isRead).map((alert) => `memo:${alert.id}`),
    ...scopedAttendanceNotifications.map((notification) => approvalNotificationSeenId(notification.id, notification.status)),
  ], [scopedMemoAlerts, scopedAttendanceNotifications]);
  const notificationCount = notificationScope && loadedNotificationScope === notificationScope && memoReady && !attendanceLoading
    ? unseenNotificationIds(unreadNotificationIds, seenIds).length : 0;

  const markCurrentNotificationsSeen = useCallback(() => {
    if (notificationScope) {
      const nextSeen = new Set([...seenIds, ...unreadNotificationIds]);
      setSeenOverride({ scope: notificationScope, ids: nextSeen });
      try { saveSeenNotificationIds(window.localStorage, notificationScope, nextSeen, unreadNotificationIds); }
      catch { /* Session-only seen state remains active when storage is unavailable. */ }
    }
  }, [notificationScope, seenIds, unreadNotificationIds]);
  const toggleBell = () => {
    if (!isBellOpen) {
      if (notificationScope && loadedNotificationScope === notificationScope && memoReady && !attendanceLoading) markCurrentNotificationsSeen();
      else pendingSeenOnLoadRef.current = notificationScope;
    } else pendingSeenOnLoadRef.current = null;
    setIsBellOpen((open) => !open);
  };

  useEffect(() => {
    if (!notificationScope) return;
    const syncSeenFromAnotherTab = (event: StorageEvent) => {
      if (event.key !== notificationScope) return;
      try { setSeenOverride({ scope: notificationScope, ids: readSeenNotificationIds(window.localStorage, notificationScope) }); }
      catch { /* Local session state remains available. */ }
    };
    window.addEventListener("storage", syncSeenFromAnotherTab);
    return () => window.removeEventListener("storage", syncSeenFromAnotherTab);
  }, [notificationScope]);

  useEffect(() => {
    if (isBellOpen && notificationScope && pendingSeenOnLoadRef.current === notificationScope
      && loadedNotificationScope === notificationScope && memoReady && !attendanceLoading) {
      pendingSeenOnLoadRef.current = null;
      markCurrentNotificationsSeen();
    }
  }, [isBellOpen, notificationScope, loadedNotificationScope, memoReady, attendanceLoading, markCurrentNotificationsSeen]);

  useEffect(() => {
    if (!notificationScope || loadedNotificationScope !== notificationScope || !memoReady || attendanceLoading) {
      previousUnreadRef.current = null;
      return;
    }
    const ids = new Set(unseenNotificationIds(unreadNotificationIds, seenIds));
    const previous = previousUnreadRef.current;
    if (previous?.scope === notificationScope && hasNewUnreadNotification(previous.ids, ids)
      && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      bellIconRef.current?.animate([
        { transform: "rotate(0deg)" },
        { transform: "rotate(15deg)" },
        { transform: "rotate(-12deg)" },
        { transform: "rotate(8deg)" },
        { transform: "rotate(-4deg)" },
        { transform: "rotate(0deg)" },
      ], { duration: 560, easing: "ease-in-out" });
    }
    previousUnreadRef.current = { scope: notificationScope, ids };
  }, [notificationScope, loadedNotificationScope, memoReady, attendanceLoading, unreadNotificationIds, seenIds]);

  useEffect(() => {
    const previous = previousBadgeCountRef.current;
    if (previous !== null && previous > 0 && notificationCount > 0 && previous !== notificationCount
      && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      badgeRef.current?.animate([
        { transform: "scale(0.82)", opacity: 0.65 },
        { transform: "scale(1.12)", opacity: 1 },
        { transform: "scale(1)", opacity: 1 },
      ], { duration: 260, easing: "ease-out" });
    }
    previousBadgeCountRef.current = notificationCount;
  }, [notificationCount]);

  const cancelSidebarCollapse = () => {
    if (collapseTimer.current !== null) clearTimeout(collapseTimer.current);
    collapseTimer.current = null;
  };
  const expandSidebar = () => {
    cancelSidebarCollapse();
    if (sidebarMode === "hover") setIsDesktopSidebarExpanded(true);
  };
  const scheduleSidebarCollapse = () => {
    cancelSidebarCollapse();
    if (sidebarMode !== "hover" || isModeMenuOpen) return;
    collapseTimer.current = setTimeout(() => {
      const focused = document.activeElement;
      const keyboardFocusInside = focused instanceof HTMLElement && sidebarRef.current?.contains(focused) && focused.matches(":focus-visible");
      if (!sidebarRef.current?.matches(":hover") && !keyboardFocusInside) setIsDesktopSidebarExpanded(false);
      collapseTimer.current = null;
    }, 400);
  };
  const selectSidebarMode = (mode: SidebarMode) => {
    cancelSidebarCollapse();
    setSidebarMode(mode);
    updatePreferences({ sidebar: mode });
    setIsDesktopSidebarExpanded(false);
    setIsModeMenuOpen(false);
    requestAnimationFrame(() => modeButtonRef.current?.focus());
  };
  const closeModeMenu = () => {
    setIsModeMenuOpen(false);
    if (sidebarMode === "hover" && !sidebarRef.current?.matches(":hover")) {
      cancelSidebarCollapse();
      collapseTimer.current = setTimeout(() => {
        if (!sidebarRef.current?.matches(":hover")) setIsDesktopSidebarExpanded(false);
      }, 400);
    }
  };
  useEffect(() => {
    if (!isModeMenuOpen) return;
    const frame = requestAnimationFrame(() => {
      modeMenuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isModeMenuOpen]);
  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_MODE_KEY, sidebarMode);
    } catch {
      // The selected mode remains available for this session when storage is disabled.
    }
  }, [sidebarMode]);
  useEffect(() => () => {
    if (collapseTimer.current !== null) clearTimeout(collapseTimer.current);
  }, []);
  useEffect(() => {
    const desktopPointer = window.matchMedia("(min-width: 48rem) and (hover: hover) and (pointer: fine)");
    const handleModeChange = () => {
      setIsModeMenuOpen(false);
      if (modeMenuRef.current?.contains(document.activeElement)) {
        if (desktopPointer.matches) modeButtonRef.current?.focus();
        else (document.activeElement as HTMLElement).blur();
      }
      if (desktopPointer.matches) setIsMobileNavOpen(false);
      else setIsDesktopSidebarExpanded(false);
    };
    desktopPointer.addEventListener("change", handleModeChange);
    return () => desktopPointer.removeEventListener("change", handleModeChange);
  }, []);
  useEffect(() => {
    if (isBellOpen) {
      setIsBellMounted(true);
      const frame = requestAnimationFrame(() => setIsBellVisible(true));
      return () => cancelAnimationFrame(frame);
    }
    if (popoverRef.current?.contains(document.activeElement)) bellRef.current?.focus();
    setIsBellVisible(false);
    const timer = setTimeout(() => setIsBellMounted(false), 360);
    return () => clearTimeout(timer);
  }, [isBellOpen]);
  useEffect(() => {
    if (!isBellOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (bellRef.current?.contains(target) || popoverRef.current?.contains(target))) return;
      setIsBellOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsBellOpen(false);
        bellRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isBellOpen]);

  // Prefetch the Trash count once the active data is loaded so the
  // sidebar badge appears without forcing the user to visit the page.
  useEffect(() => {
    if (attendanceLoading || !workspace) return;
    void loadDeletedAttendanceData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attendanceLoading, workspace]);

  const handleSignOut = () => {
    void signOut();
  };
  const sidebarExpanded = sidebarMode === "expanded" || (sidebarMode === "hover" && isDesktopSidebarExpanded);

  return (
    <div className={`min-h-screen bg-slate-50 flex ${sidebarMode === "expanded" ? "watts-sidebar-mode-expanded" : ""}`}>
      <aside
        ref={sidebarRef}
        className={`watts-desktop-sidebar fixed inset-y-0 left-0 z-30 hidden flex-col overflow-x-hidden border-r border-slate-200 bg-white shadow-sm ${sidebarExpanded ? "w-64" : "w-16"}`}
        onMouseEnter={expandSidebar}
        onMouseLeave={scheduleSidebarCollapse}
        onFocusCapture={expandSidebar}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) scheduleSidebarCollapse();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            if (isModeMenuOpen) closeModeMenu();
            else if (sidebarMode === "hover") setIsDesktopSidebarExpanded(false);
          }
        }}
      >
        <SidebarContent
          key={location.pathname}
          pathname={location.pathname}
          workspace={workspace}
          role={role}
          hrScope={hrScope}
          hasMainAccess={hrScope === "MAIN" || (role === "Admin" && adminWorkspaces.includes("WAIS") && adminOffice !== "APP")}
          unifiedAdmin={role === "Admin" && adminWorkspaces.length > 1}
          trashCount={deletedAttendanceCount}
          onSignOut={handleSignOut}
          collapsed={!sidebarExpanded}
        />
        <button
          ref={modeButtonRef}
          type="button"
          onClick={() => {
            cancelSidebarCollapse();
            setIsModeMenuOpen((open) => !open);
          }}
          className="mx-2 mb-2 flex min-h-9 items-center gap-3 rounded-lg px-4 text-sm text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          aria-label={`Sidebar mode: ${sidebarMode === "hover" ? "Expand on hover" : sidebarMode}`}
          aria-haspopup="menu"
          aria-expanded={isModeMenuOpen}
          title={sidebarExpanded ? undefined : "Sidebar mode"}
        >
          <PanelLeft className="h-4 w-4 flex-none" />
          <span aria-hidden={!sidebarExpanded} className={`watts-sidebar-label overflow-hidden whitespace-nowrap ${sidebarExpanded ? "max-w-40 opacity-100" : "max-w-0 -translate-x-1 opacity-0"}`}>Sidebar mode</span>
        </button>
      </aside>

      {isModeMenuOpen && <>
        <div className="watts-desktop-mode-menu fixed inset-0 z-40 hidden" onClick={closeModeMenu} aria-hidden="true" />
        <div
          ref={modeMenuRef}
          className={`watts-desktop-mode-menu fixed bottom-2 z-50 hidden w-48 rounded-lg border border-slate-200 bg-white p-1 shadow-xl ${sidebarExpanded ? "left-[16.5rem]" : "left-[4.5rem]"}`}
          role="menu"
          aria-label="Sidebar mode"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) closeModeMenu();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              closeModeMenu();
              modeButtonRef.current?.focus();
            } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
              event.preventDefault();
              const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
              const index = options.indexOf(document.activeElement as HTMLButtonElement);
              const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
              options[next]?.focus();
            }
          }}
        >
          {([ ["expanded", "Expanded"], ["collapsed", "Collapsed"], ["hover", "Expand on hover"] ] as const).map(([mode, label]) => (
            <button key={mode} type="button" role="menuitemradio" aria-checked={sidebarMode === mode} tabIndex={sidebarMode === mode ? 0 : -1} onClick={() => selectSidebarMode(mode)} className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100">
              {label}{sidebarMode === mode && <Check className="h-4 w-4 text-brand-700" />}
            </button>
          ))}
        </div>
      </>}

      {isMobileNavOpen && (
        <div className="watts-touch-drawer fixed inset-0 z-40">
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => setIsMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col bg-white border-r border-slate-200 shadow-xl">
            <button
              type="button"
              onClick={() => setIsMobileNavOpen(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700"
              aria-label="Close menu"
            >
              <X className="w-5 h-5" />
            </button>
            <SidebarContent
              key={location.pathname}
              pathname={location.pathname}
              workspace={workspace}
              role={role}
              hrScope={hrScope}
              hasMainAccess={hrScope === "MAIN" || (role === "Admin" && adminWorkspaces.includes("WAIS") && adminOffice !== "APP")}
              unifiedAdmin={role === "Admin" && adminWorkspaces.length > 1}
              trashCount={deletedAttendanceCount}
              onSignOut={() => {
                setIsMobileNavOpen(false);
                handleSignOut();
              }}
              onNavigate={() => setIsMobileNavOpen(false)}
            />
          </aside>
        </div>
      )}

      <div className="watts-desktop-offset flex-1 flex flex-col min-w-0">
        <header className="w-full shrink-0 sticky top-0 z-20">
          <div className={`${APP_SHELL_HEADER_HEIGHT} flex w-full items-center justify-between gap-3 px-4 sm:px-6`}>
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setIsMobileNavOpen(true)}
                className="watts-touch-menu inline-flex items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>

            </div>

            <div className="flex items-center gap-2">
              <ThemeToggle />

              <div className="relative">
                <button
                  ref={bellRef}
                  type="button"
                  onClick={toggleBell}
                  className="watts-notification-trigger relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 active:scale-95"
                  aria-label={`Notifications${notificationCount ? `, ${notificationCount} unseen` : ""}`}
                  aria-expanded={isBellOpen}
                  aria-controls="notifications-popover"
                >
                  <Bell ref={bellIconRef} className={`watts-notification-bell w-5 h-5 ${notificationCount > 0 ? "watts-notification-bell-unread" : ""}`} />

                  <span ref={badgeRef} aria-hidden="true" className={`watts-notification-badge absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-brand-600 text-on-brand text-[10px] font-bold flex items-center justify-center shadow-sm ring-2 ring-white dark:ring-slate-900 ${notificationCount ? "watts-notification-badge-visible watts-notification-badge-pulse" : "watts-notification-badge-hidden"}`}>
                    {notificationCount ? notificationBadgeLabel(notificationCount) : ""}
                  </span>
                </button>

                {isBellMounted && (
                  <>
                    <div ref={popoverRef} id="notifications-popover" aria-hidden={!isBellVisible} inert={!isBellVisible} className={`absolute right-0 z-40 mt-2 w-[340px] max-w-[calc(100vw-1rem)] origin-top-right overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_18px_45px_rgba(15,23,42,0.16)] transition-[opacity,transform] duration-[360ms] ease-out motion-reduce:transition-none ${isBellVisible ? "translate-y-0 scale-100 opacity-100" : "pointer-events-none -translate-y-2 scale-[0.98] opacity-0"}`}>
                      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-3.5 py-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900">
                            Notifications
                          </p>
                        </div>

                        {notificationCount > 0 && (
                          <button
                            type="button"
                            onClick={() => { markCurrentNotificationsSeen(); markAllMemoAlertsAsRead(); }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800 whitespace-nowrap"
                          >
                            <CheckCheck className="w-4 h-4" />
                            Mark all read
                          </button>
                        )}
                      </div>

                      <div className="max-h-[min(420px,calc(100dvh-8rem))] overflow-y-auto">

                        {scopedAttendanceNotifications.length === 0 && scopedMemoAlerts.length === 0 && <div className="px-4 py-8 text-center text-xs text-slate-500">You are all caught up.</div>}
                        {scopedAttendanceNotifications.map((notification) => { const denied = notification.status === "declined" || notification.status === "rejected"; return <div key={notification.id} className="border-b border-slate-100 px-3.5 py-2.5 transition-colors hover:bg-slate-50"><div className="flex items-start gap-2.5"><span className={`mt-2 h-2 w-2 flex-none rounded-full ${denied ? "bg-rose-400" : "bg-emerald-400"}`} aria-hidden="true" /><div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><p className="text-sm font-semibold text-slate-900">{notification.employeeName}</p><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${notification.status === "approved" ? "bg-success-100 text-success-700" : denied ? "bg-danger-100 text-danger-700" : "bg-warning-100 text-warning-700"}`}>{notification.status}</span></div><p className="mt-1 text-xs font-medium text-slate-600">{notification.title}</p><p className="mt-1 text-[11px] text-slate-500">Date: {notification.workDate} • Time: {notification.lateTime}</p>{notification.createdAt && <p className="mt-1 text-[11px] text-slate-400">Updated {new Date(notification.createdAt).toLocaleString()}</p>}</div></div></div>; })}

                        {scopedMemoAlerts.length === 0 ? null : (
                          scopedMemoAlerts.map((alert) => (
                            <div
                              key={alert.id}
                              className={`px-3.5 py-2.5 border-b border-slate-100 last:border-b-0 ${
                                alert.isRead ? "bg-white" : "bg-emerald-50/50"
                              }`}
                            >
                              <div className="flex items-start gap-3">
                                <div
                                  className={`mt-2 h-2 w-2 rounded-full flex-shrink-0 ${
                                    alert.isRead
                                      ? "bg-slate-300"
                                      : "bg-emerald-400 shadow-[0_0_0_3px_rgba(52,211,153,0.14)]"
                                  }`}
                                >
                                  <span className="sr-only">{alert.isRead ? "Read" : "Unread"}</span>
                                </div>

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-3">
                                    <p className="text-sm font-semibold text-slate-900 truncate">
                                      {alert.name}
                                    </p>
                                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-danger-50 text-danger-700 border border-danger-100 whitespace-nowrap">
                                      {alert.totalLates} lates
                                    </span>
                                  </div>

                                  <p className="text-xs text-slate-600 mt-1 leading-5">
                                    {alert.message}
                                  </p>

                                  <p className="text-[11px] text-slate-500 mt-1.5">
                                    Total late minutes: {alert.totalMinutesLate}
                                  </p>
                                </div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <div
            key={location.pathname}
            className="ui-fade-in-up max-w-7xl mx-auto"
          >
            <Outlet />
          </div>
        </main>
        <footer className="px-5 pb-3 text-center text-[10px] text-slate-400">© 2026 APP Electric Corporation</footer>
      </div>
    </div>
  );
}
