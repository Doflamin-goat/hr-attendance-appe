# HR Attendance System — QA and WAIS adoption readiness

**Date:** 2026-12-01 (Asia/Manila)

**Branch:** `checkpoint/02-novera-ui-redesign`
**Scope:** Verification only. No application, migration, database, or account data was changed.

## Verdict

| Decision | Verdict | Reason |
| --- | --- | --- |
| Next checkpoint | **NOT READY** | 16 automated assertions and lint fail; essential authorization, attendance reconciliation, and migration 080 PostgreSQL behavior remain unverified. |
| WAIS/MAIN adoption | **NOT READY** | MAIN-specific processing exists, but no WAIS account/runtime validation was possible; Department company counts use workspace rather than employer, and multiple department membership is absent. |

No production database mutations, uploads, employee edits, deletions, SQL execution, commits, pushes, or branch switches were performed. The localhost browser may connect to production, so browser QA was read-only. **User-provided deployment state:** migration 080 was applied successfully; it is immutable. This was not independently checked against Supabase migration history. There is no local migration numbered above 080. Migrations 077–080 are currently untracked in Git; the current working tree has extensive pre-existing changes and is not a recoverable checkpoint.

## Automated and browser evidence

| Check | Result |
| --- | --- |
| Full `tests/*.test.mts` suite | **FAIL** — 423 tests, 407 passed, 16 failed, 0 skipped. |
| TypeScript / production build | **PASS** — `npm run build` completed (`tsc -b` and Vite, 1,887 modules). Vite emitted a bundle-size warning. |
| ESLint | **FAIL** — 25 errors, 11 warnings, including hook/effect rules and two use-before-declaration reports. |
| `git diff --check` | **PASS** — no whitespace errors; Git emitted line-ending conversion warnings. |
| Browser | **PARTIAL** — native Edge at `localhost:5173`, APP/ITC HR account, 1920px desktop. Dashboard, Employees, Late, Undertime, Half-Day, Absences, Exemptions, Leave, Service, Paid Rest, Calendar, Departments, Settings, Recycle Bin, and Suspension loaded. Dashboard and Suspension were inspected more deeply in light and dark themes. |
| Database runtime | **NOT TESTED** — no production or isolated PostgreSQL/RLS/RPC/trigger/concurrency execution. Source assertions and synthetic tests do not establish production behavior. |
| Browser console, Network, computed contrast, tablet/mobile | **NOT TESTED** — the available native browser surface did not expose these measurements; no alternate browser automation was available. |

At desktop width, the five Dashboard KPI cards appeared in one row with readable metrics and no observed overflow in both themes. Short labels (Employees, Late, Memos, Suspensions) retained their meaning. The File History preview showed five of 73 uploads. Its complete-history dialog showed search, month/year filters, 73 matching records, ten rows on page 1 of 8, and action buttons; no destructive action was used. The Suspension form opened with required indicators, disabled Save, readable dark controls, and no premature validation error. The last-row three-dot menu floated with View, Edit, and Cancel visible and did not add an internal table scrollbar. These are observations of presentation, not proof of save/reconciliation behavior. Screenshots were captured in the browser inspection session but no file artifacts were saved.

## Module assessment

`PARTIAL` means page access and/or source/synthetic test evidence exists, but end-to-end behavior remains unverified. It does not mean every listed workflow passed.

| Module | APP/ITC | WAIS/MAIN | Evidence and limit |
| --- | --- | --- | --- |
| Authentication, sessions, roles, sidebar | PARTIAL | NOT TESTED | Protected routes and role checks are present in source; manual account selection observed. Logout, reset, expiration, direct URL denial, missing claims, and RLS need runtime role tests. |
| Dashboard, upload/history, Excel | PARTIAL | NOT TESTED | Five-card desktop layout and 5/73 history modal observed. Upload, deletion/restoration, refresh, export values and scoped disclosure were not executed. |
| Employees and profiles | PARTIAL | NOT TESTED | Directory/profile routes loaded; source and focused tests cover several UI/data paths. CRUD, photo cache/network, duplicate names, and recovery were not exercised against DB. |
| Late, Undertime, Half-Day, Absences | PARTIAL | NOT TESTED | Routes loaded and attendance regressions ran with fixtures. Punch parsing, precedence, reupload, deletion, restoration and cross-module reconciliation need isolated runtime tests. |
| Exemptions and date rules | PARTIAL | NOT TESTED | Route loaded; static/synthetic coverage exists. Approval effects and boundary/legacy rules need runtime verification. |
| Leave/SIL/VL | PARTIAL | NOT TESTED | Route loaded and normalized-duration tests ran. Approval, pending reservation, cancellation history, Saturday totals and conflicts need staged data checks. |
| Service and Paid Rest | PARTIAL | NOT TESTED | Routes loaded and focused tests ran; authorization/overnight selection, cancellation and reconciliation were not performed. |
| Suspension / migration 080 | PARTIAL | NOT TESTED | APP/ITC HR registry, form, modal and action menu inspected. Applied SQL triggers, effects, latest-upload supersession, recovery, NULL-ID handling, audit confidentiality, and concurrency are **NOT TESTED** at PostgreSQL runtime. |
| Calendar | PARTIAL | NOT TESTED | Route loaded; model and authorization source tests ran. Event writes, participant rules, dates and confidential exclusions need staged checks. |
| Departments | FAIL | NOT TESTED | Company filter uses `employer`, but summary counts use `workspace`; membership supports one `department` only. See issues below. |
| Settings | FAIL | NOT TESTED | About page still presents links instead of the requested direct overview/privacy/capabilities/contact page. Preferences persistence/reset and logout not exercised. |
| Recycle Bin | PARTIAL | NOT TESTED | Route loaded; source tests cover scope/reconciliation. Restore/delete and confidential Suspension access need isolated role tests. |
| Notifications, shared forms, action menus, responsive UI | PARTIAL | NOT TESTED | Basic desktop light/dark and Suspension last-row menu observed. First/middle rows, other menus, all modal states, reduced motion, WCAG computed contrast, mobile and tablet not measured. |

The APP/ITC HR account could display an employee whose **employer** is WAIS. That alone is not a workspace leak: employer/company and attendance workspace are distinct, and APP/ITC may manage employees from both companies. No WAIS/MAIN or Admin account was used during browser QA.

## Confirmed issues and reproduction

| Severity | Issue, reproduction, affected file | Recommended correction |
| --- | --- | --- |
| **MEDIUM** | Department company totals count `employee.workspace` instead of `employee.employer` in `src/utils/departments.ts`. An APP/ITC employee with WAIS employer is counted as APP in a department card. | Use actual employer for company totals; preserve workspace only for attendance authorization. Add fixture with APP/ITC + WAIS employer. |
| **MEDIUM** | Multiple department membership is absent: `groupDepartments()` places each employee in only `employee.department`; `src/services/employeeService.ts` reads a single field. Codilan cannot appear in Engineering and Information Technology while counting once in global headcount. | Design primary/additional membership with forward-only schema change only after approval; use employee ID for deduplicated totals. |
| **MEDIUM** | Automated QA gate fails: 16 assertions (details below) and ESLint has 25 errors/11 warnings. Some are stale literal/source assertions, but remaining semantics have not all been proved. | Triage each assertion against intended behavior, preserve coverage, fix actual defects, then rerun the full gates. |
| **LOW** | Settings > About shows branding plus links to About/Privacy/Contact instead of content directly on one page (`src/pages/SettingsPage.tsx`). | Render verified overview, capabilities, confidentiality and support details directly; do not invent metadata. |
| **LOW** | `docs/suspension-080-review.md` says migration 080 is unapplied and ready for manual SQL review, contradicting the user-confirmed successful application. | Update historical documentation after an authorized documentation task; do not edit applied migration 080. |

No **CRITICAL** or **HIGH** defect was confirmed by this read-only QA. Unverified RLS, confidentiality, recovery and attendance effects are material **release risks**, not passed checks or proven defects.

### Failed test triage

Eight failures match the earlier Suspension review's pre-existing source-assertion list: Leave registry `cancelledRequests`; ITC/MAIN Exemptions filter text; Admin Exemptions old color class; footer markup; Admin Late Analysis label; avatar inline `onError`; Dashboard file-history columns literal. Leave still loads `historyRequests` and filters selected history by employee, so the removed `cancelledRequests` identifier is not by itself proof that cancelled history vanished. Dashboard still defines all six file-history columns for the HR view; the old literal conditional is absent. These still require behavioral checks before rewriting assertions.

Eight other failures concern Employees action-menu markup, employee count formatting callsite, notification unread badge color, Paid Rest required-label markup, Recycle Bin Delete All wording, Service modal condition, Service authorization blank placeholder, and sidebar `Late` label. Several correspond to intentional recent UI changes. In particular, Recycle Bin's new confirmation explicitly excludes confidential Suspensions and Service records; the prior assertion expects a blanket “all items” sentence. Verify the actual delete scope against this wording before changing the test. The test suite's failures are **not** counted as passed merely because source expectations appear stale.

ESLint errors include `src/pages/AttendanceRecords.tsx:101` and `src/pages/DepartmentProfilePage.tsx:23` use-before-declaration reports, and React hook/effect/ref/fast-refresh violations elsewhere. Build succeeds, but the lint gate remains failed. No production code or tests were changed during this assessment.

## WAIS/MAIN adoption plan — assessment only

1. Inventory shared pages/services and MAIN-specific processing. The attendance context branches on `hrScope === "MAIN"`, validates MAIN C/In/C/Out input, loads MAIN daily attendance, and has MAIN-only manual check-in/check-out and reconciliation paths. Do not substitute ITC parsing or calculations for these paths.
2. Resolve company-vs-workspace counts before adoption. Preserve an employee's `employer` independently from `workspace` and `hr_scope`; test APP/ITC employees employed by WAIS. Decide whether multiple department membership is required, then design an ID-based association and unique workforce count. This would require a newly approved **forward-only** migration, not edits or reruns of applied migrations.
3. In an isolated staging project with synthetic APP/ITC and WAIS/MAIN identities, compare upload/reupload, manual precedence, Leave/SIL/VL, Service, Paid Rest, Exemptions, Suspension 080, Recycle Bin, Calendar, notifications and four-sheet Excel results. Exercise HR/Admin and denied-role paths, direct RPC calls, RLS, audit reads and concurrent uploads/corrections. Preserve existing WAIS attendance records and MAIN-specific calculations.
4. Reconcile staging migration history with production's applied history before any deployment plan. Migration 080 is reported applied; no newer local migration exists. Do not rerun 077–080 as an adoption shortcut. Version-control the verified migration files before any next checkpoint.

## Future individual email authentication — assessment only

Use individually provisioned or controlled-registration email accounts with verification and reset; retire manual account selection only after existing accounts are mapped. Resolve role, workspace and HR scope on the server from authorized account metadata, reject null/invalid combinations, and prevent self-assigned privileges. Preserve session expiry/refresh, APP/ITC vs WAIS/MAIN RLS and RPC checks, actor identity in audit logs, and a documented migration/recovery path for current accounts. Test role changes, sign-out, reset, revoked users and cross-workspace direct calls in staging before release.

## Manual verification still required

These steps need isolated staging fixtures or authorized non-HR test accounts; **do not run writes against production**.

| Page/area | Exact check and expected result | Why manual/staged |
| --- | --- | --- |
| Login / direct routes | Sign in as APP HR, WAIS HR, Admin and denied user; refresh, expire session, sign out, open forbidden URLs and call write RPCs with missing/invalid claims. Only authorized scope works; no Suspension audit leak. | Only APP HR browser session available; production RLS not exercised. |
| Dashboard / uploads | Import fixture twice, edit/delete/restore its source, check five-card totals and File History, then compare authorized Excel rows to source data. No duplicates, no cross-scope rows. | Production upload/delete would mutate attendance. |
| Attendance + Suspension 080 | For served/future dates, upload punches before/after Suspension; correct, cancel, restore and run concurrent upload. Manual records and approved Leave/Service/Paid Rest/Exemptions remain protected; ledger/audit reconcile atomically with provenance. | PostgreSQL triggers, locking and effects need real runtime tests. |
| Employees / Departments | Create APP/ITC employee with WAIS employer; verify company totals. Add second department if/when implemented; employee appears in both but global headcount increments once. | Current grouping defect; no live employee edit authorized. |
| Leave / Service / Paid Rest | Use synthetic Saturday/overnight fixtures and approval/cancellation paths; compare normalized Leave and Half-Day/Absence outcomes. Unselected employees get no Paid Rest. | Stateful DB calculations and conflicts. |
| Recycle Bin / Calendar | Restore each record class with collisions; test confidential Suspension visibility and event participants with denied roles. Unsafe restore is rejected. | Role/RLS/transaction safety. |
| Responsive and accessibility | At desktop, tablet and phone widths inspect KPI grid, dialogs, sidebar, tables and first/middle/last action menus in both themes; measure normal-text/control contrast and console/network errors. | Native browser inspection provided desktop visuals, not viewport controls or computed values. |

**Next decision:** Correct the confirmed functional issues and test/lint failures, validate migration 080 and scoped workflows in isolated PostgreSQL, and re-run QA. Only then reassess checkpoint and WAIS readiness. No corrections, checkpoint creation, WAIS rollout or authentication redesign was performed here.
