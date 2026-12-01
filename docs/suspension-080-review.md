# Migration 080 manual review checkpoint

**Current status: applied to production, as confirmed by the project owner.** This document records the pre-application manual review; its earlier readiness and rollback statements are historical, not current deployment instructions. Migration 080 is now immutable. The application was not independently verified against Supabase migration history during the 2026-12-01 QA pass. PostgreSQL trigger behavior, authorization, reconciliation and concurrency still require isolated runtime verification. No SQL was executed for this documentation update.

Legacy attendance identity follow-up (historical, before successful application): production rollback was confirmed externally (`suspensions`, `suspension_dates`, and `suspension_effects` returned NULL). Impact previews and the shared apply path now resolve NULL employee IDs in legacy generated Absence, Late and Undertime rows only when the normalized name identifies exactly one non-deleted employee in the authorized APP/ITC or WAIS/MAIN scope. Ambiguous matches raise before existing records are suppressed; explicit employee IDs retain precedence. Manual Absence and Undertime checks use the same rule, while the name-only manual Late check requires a unique match. The generated guard covers NULL-ID Absences as well as Late and Undertime; the manual Undertime guard uses its explicit ID when present and the unique-name rule only for legacy NULL IDs. Two focused source tests cover duplicate names and legacy NULL-ID paths. These static checks do not replace PostgreSQL runtime verification of name matching and transaction rollback.

Targeted provenance follow-up: the MAIN daily classifier now refreshes its saved derived metrics whenever the upload source ID changes, including a newer upload with all-zero Late, Undertime and Half-Day metrics. The snapshot records the source file ID; clearing Suspension restores it only when that ID matches the current daily row and the WAIS upload is live. If current provenance cannot be established, recovery fails for manual HR resolution. Initial save now rejects manually corrected MAIN punches, matching correction and restoration. Historical correction skips an older effect only when a newer, live, same-class effect for the same date (and Half-Day period) has source-backed evidence; unrelated live uploads no longer justify reconciliation. A suppressed Absence that conflicts with MAIN punches also requires manual resolution. This conservative rule can block automatic recovery after an on-time replacement upload with no matching effect-ledger entry. Focused source assertions cannot prove PostgreSQL trigger ordering or concurrency; those remain manual runtime verification items.

After the first Supabase attempt failed with SQLSTATE 42601 near line 240, the two missing closing parentheses in `suspension_apply_dates` (Late and Generated Undertime effect queries) were corrected. Both ordinary save edits and cancellation now lock every future date being removed, then reject any unreconciled `suspension_effects` entry or uploaded source attendance; HR must use the confirmed source-backed recovery RPC. `suspension_generated_guard` uses UUID `array_agg(... order by ...)[1]` instead of an unsupported `min(uuid)` aggregate. The prior audit SELECT and INSERT access for non-Suspension entities remains intact; Suspension audit payloads are HR scope-limited. No PostgreSQL parser was available locally, so full SQL/PL/pgSQL syntax remains unverified until manual review. The failed migration transaction is expected to have rolled back, but that must be confirmed read-only before any retry.

Targeted follow-up validation: 20 focused source/model/provenance tests passed; `git diff --check` and a trailing-whitespace scan passed. These checks do not parse or execute PostgreSQL SQL.

**Do not execute automatically.** `supabase/migrations/080_suspension_management.sql` was prepared as a forward-only draft after migration 079. The SQL below is historical pre-application review material. Do not reapply migration 080. No production connection or SQL execution was used in preparing it.

The migration creates `suspensions` (one disciplinary record) and `suspension_dates` (actual effective or cancelled working dates). A partial unique index on `(employee_id, work_date)` prevents two effective suspensions for the same employee/date, including concurrent submissions. HR-only RLS allows scoped reads. Tables grant no direct writes to authenticated users. `suspension_require_hr()` derives role, workspace and HR scope from trusted authentication helpers and rejects NULL or invalid pairs. Admin has no disciplinary read or write access.

`suspension_impact(employee_id, dates, exclude_id)` returns date-level conflict flags and generated-record counts. `save_suspension(id, employee_id, schedule_mode, dates, reason, offense_number, memo_reference, authorized_by, approved_by, confirm_impact, request_id)` rechecks employee ownership, dates, conflicts and confirmation in one transaction. A create receives a stable client request UUID. The database serializes that identity with an advisory lock, enforces its uniqueness, and returns the original record ID on an identical retry without adding another audit entry; reuse with a different business payload or scope is rejected. The request ID remains in the open form across a failed or ambiguous network response. Employee/day locks and the effective-date unique index protect overlapping submissions. `cancel_suspension(id, reason)` cancels future effective dates only and keeps served dates.

Generated Absences, Lates, Undertime and Half-Day rows on effective dates are soft-deleted, and triggers suppress later generation. `suspension_effects` records both existing suppressed rows and later upload rows prevented by Suspension, including source-file provenance. Manual records, Leave, Service assignments, Paid Rest and individual Exemptions block conflicting Suspension saves; reciprocal guards reject newly introduced overlaps. APP source punches remain untouched and mark the date for HR review. WAIS daily punches remain untouched; their pre-suspension derived late/undertime/half-day flags are stored in `suspension_original_metrics` before being cleared. Cancelling a future date restores stored flags. The migration does **not** determine pay treatment or deduct SIL/VL.

`suspension_correction_impact` provides an HR-scoped date-level preview. The UI displays affected counts, source file IDs and punch counts, requires a reason and explicit confirmation, then passes the preview to `correct_suspension_dates`. The write RPC rechecks the scope, dates, conflicts and preview under employee/date locks. It cancels only selected effective dates, including future dates with uploaded evidence, and restores source-backed generated rows and WAIS daily derived metrics atomically. It never guesses a generated Absence. Missing provenance, obsolete sole sources, ambiguous generated rows, changed suppressed rows and manual/authorized conflicts reject the correction with the affected date for manual HR resolution. The audit log records the reason and impact. Upload triggers share a date advisory lock with correction and fail fast on contention; actual concurrency behavior still requires PostgreSQL verification.

## Recovery and restoration contracts

`suspension_correction_impact(id, dates)` and `correct_suspension_dates(id, dates, reason, true, expected_impact)` now cover selected served **and future** effective dates. Uploaded future evidence uses the same source-backed effect ledger, current source checks, employee/date locks, conflict checks, and audit path as historical correction. Ordinary future cancellation without uploaded evidence remains separate. Missing provenance or conflicting manual and authorized records stop the transaction for manual HR resolution.

`delete_suspension(id, reason, true, expected_impact)` invokes that correction path for every effective date and then soft-deletes the parent atomically. The preview is `suspension_correction_impact` for all effective dates, or `[]` when none remain. The original effective date set is retained. Previously cancelled dates and the served/cancelled audit history remain intact.

`list_deleted_suspensions()` is a dedicated HR-only Recycle Bin read path; ordinary SELECT excludes soft-deleted disciplinary records. `suspension_restore_impact(id)` returns original effective dates and current attendance/conflict counts. `restore_suspension(id, reason, true, expected_impact)` rechecks active employee eligibility, scope, overlapping dates, manual/Leave/Service/Paid Rest/Exemption conflicts, live upload evidence and exact preview under employee/date locks. It reactivates only the saved effective date set through `suspension_apply_dates`, the same suppression and effect-ledger helper used by initial saves. The restore audit retains the deleting actor and time. Every write requires a reason and explicit HR confirmation; insufficient evidence rolls back the entire operation.

Migration 002 left `audit_logs` readable by every authenticated user. Migration 080 replaces that policy so Suspension audit payloads are visible only to HR in the matching workspace/HR scope, while other audit entries retain their prior access. It also rejects client-side insertion of forged Suspension audit entries. The security-definer Suspension RPCs continue to write their own audit rows.

## Preflight SQL — read-only

```sql
select to_regclass('public.employees') as employees,
       to_regclass('public.absences') as absences,
       to_regclass('public.main_daily_attendance') as main_daily_attendance,
       to_regclass('public.paid_rest_upload_punches') as app_punches,
       to_regclass('public.suspensions') as suspension_table_before_080,
       to_regclass('public.suspension_effects') as effects_table_before_080;

select policyname,cmd,qual,with_check from pg_policies
where schemaname='public' and tablename='audit_logs';

select proname from pg_proc where pronamespace='public'::regnamespace
  and proname in ('attendance_role','attendance_workspace','attendance_hr_scope',
    'employee_name_key','paid_rest_source_live','reconcile_paid_rest_day');

select table_name,column_name from information_schema.columns
where table_schema='public' and table_name in
  ('employees','absences','late_records','generated_undertimes','half_day_records',
   'leave_requests','service_events','service_event_employees','paid_rest_records',
   'exemptions','main_daily_attendance','paid_rest_upload_punches')
  and column_name in ('employee_id','employee_name','workspace','hr_scope','work_date',
    'source_type','is_deleted','service_start','service_end','first_in','last_out')
order by table_name,column_name;
```

## Post-apply verification SQL — read-only

```sql
select tablename,policyname,cmd,roles,qual from pg_policies
where schemaname='public' and tablename in ('suspensions','suspension_dates','suspension_effects');

select policyname,cmd,qual,with_check from pg_policies
where schemaname='public' and tablename='audit_logs';

select grantee,table_name,privilege_type from information_schema.role_table_grants
where table_schema='public' and table_name in ('suspensions','suspension_dates','suspension_effects')
order by table_name,grantee,privilege_type;

select sd.employee_id,sd.work_date,count(*)
from public.suspension_dates sd where sd.state='effective'
group by sd.employee_id,sd.work_date having count(*)>1;

select s.workspace,s.hr_scope,count(*) from public.suspensions s
group by s.workspace,s.hr_scope order by s.workspace,s.hr_scope;

select create_request_id,count(*) from public.suspensions
group by create_request_id having count(*)>1;

select effect_kind,table_name,count(*) from public.suspension_effects
group by effect_kind,table_name order by effect_kind,table_name;

select proname,pg_get_function_identity_arguments(oid) as arguments
from pg_proc where pronamespace='public'::regnamespace
  and proname in ('save_suspension','suspension_impact','cancel_suspension',
    'suspension_correction_impact','correct_suspension_dates',
    'delete_suspension','list_deleted_suspensions','suspension_restore_impact',
    'restore_suspension','suspension_apply_dates');

select id,workspace,hr_scope,is_deleted,deleted_at,
  cardinality(coalesce(deleted_effective_dates,'{}'::date[])) as original_effective_dates
from public.suspensions order by created_at desc limit 25;

select action,count(*) from public.audit_logs
where entity='suspension' group by action order by action;
```

## Manual review gate

- The implementation blockers for source-backed future recovery and HR-scoped restoration are resolved in this draft. This was the pre-application manual review conclusion, not a current instruction to execute.
- PostgreSQL runtime, trigger interaction, transactional rollback and concurrent upload/correction/delete/restore behavior have not been exercised because SQL execution is prohibited for this task. A database reviewer must verify them in a controlled environment before any production decision.

## Review limitations

Focused static Suspension authorization/model tests: 12 passed. Relevant Leave, Paid Rest and MAIN source-provenance regressions: 21 passed (33 total). TypeScript and production build passed. The broader source-assertion suite still has eight pre-existing failures in Leave, Exemptions, footer, Dashboard, avatar and file history; none targets Suspension recovery. Targeted whitespace validation is recorded in the final report. These are source and frontend checks only; no PostgreSQL runtime or concurrent upload/correction/restore test was performed.

Static TypeScript and source tests cannot verify PostgreSQL syntax, trigger order under production extensions, lock contention, concurrent retries, or transaction rollback. The existing working-day utility counts Monday–Saturday and excludes Sunday. It has no holiday calendar; HR must review generated effective dates and use Multiple Dates to omit specific holidays or non-working dates. Source-backed correction and restore deliberately reject dates with insufficient current evidence for manual HR resolution. Review WAIS re-import, Leave approvals, Service, Paid Rest, soft-delete, restoration and concurrent uploads in a controlled PostgreSQL environment during controlled post-application verification.
