import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/080_suspension_management.sql", import.meta.url), "utf8");
test("Suspension write RPCs reject missing or invalid trusted scope", () => {
  assert.match(sql, /create function public\.suspension_require_hr\(\)/i);
  for (const guard of ["auth.uid() is null", "v_role is null", "v_workspace is null", "v_scope is null", "v_role<>'HR'", "v_workspace='APP' and v_scope='ITC'", "v_workspace='WAIS' and v_scope='MAIN'"]) assert.ok(sql.includes(guard), guard);
  for (const rpc of ["save_suspension", "cancel_suspension", "suspension_impact"]) assert.match(sql, new RegExp(`create function public\\.${rpc}[\\s\\S]*?perform public\\.suspension_require_hr\\(\\);`, "i"));
});
test("direct writes are revoked, dated coverage is unique, and history is audited", () => {
  assert.match(sql, /create unique index suspension_one_effective_employee_day/i);
  assert.match(sql, /revoke all on public\.suspensions,public\.suspension_dates,public\.suspension_effects from public,anon,authenticated/i);
  assert.match(sql, /create policy suspension_hr_read/i);
  assert.match(sql, /create policy suspension_dates_hr_read/i);
  assert.match(sql, /insert into public\.audit_logs/i);
  assert.match(sql, /p_confirm_impact/i);
  assert.match(sql, /pg_advisory_xact_lock/i);
});
test("generated exceptions are suppressed only on effective dates and original punches remain", () => {
  for (const table of ["absences", "late_records", "generated_undertimes", "half_day_records"]) assert.match(sql, new RegExp(`before insert or update on public\\.${table}`, "i"));
  assert.match(sql, /sd\.state='effective'/i);
  assert.doesNotMatch(sql, /delete from public\.(paid_rest_upload_punches|main_daily_attendance)/i);
  assert.match(sql, /suspension_original_metrics jsonb/i);
  assert.match(sql, /new\.first_in is not null or new\.last_out is not null/i);
  assert.match(sql, /create trigger aa0_suspension_itc_punch_review after insert on public\.paid_rest_upload_punches/i);
  assert.match(sql, /create trigger aa0_suspension_leave_guard/i);
  assert.match(sql, /create trigger aa0_suspension_paid_rest_guard/i);
  assert.match(sql, /create trigger aa0_suspension_service_membership_guard/i);
});
test("create retries use one database-enforced request identity and reject changed payloads", () => {
  assert.match(sql, /create_request_id uuid unique/i);
  assert.match(sql, /create_payload jsonb/i);
  assert.match(sql, /if p_request_id is null then raise exception/i);
  assert.match(sql, /pg_advisory_xact_lock\(hashtextextended\('suspension-request:'\|\|p_request_id::text/i);
  assert.match(sql, /v_existing\.create_payload<>v_payload/i);
  assert.match(sql, /return v_existing\.id;/i);
  assert.match(sql, /p_request_id,v_payload,auth\.uid\(\),auth\.uid\(\)/i);
  const service = readFileSync(new URL("../src/services/suspensionService.ts", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/pages/Suspension.tsx", import.meta.url), "utf8");
  assert.match(service, /p_request_id: input\.id \? null : input\.requestId/);
  assert.match(page, /requestId: crypto\.randomUUID\(\)/);
});
test("served dates require an explicitly confirmed and audited correction", () => {
  assert.match(sql, /Served dates require a separate authorized historical correction/);
  assert.match(sql, /update public\.suspension_dates set state='cancelled'[\s\S]*?work_date>v_today/);
  assert.match(sql, /create function public\.suspension_correction_impact\(p_id uuid,p_dates date\[\]\)/i);
  assert.match(sql, /create function public\.correct_suspension_dates\(p_id uuid,p_dates date\[\],p_reason text,/i);
  assert.match(sql, /p_expected_impact is null/i);
  assert.match(sql, /v_impact is distinct from p_expected_impact/i);
  assert.match(sql, /'historical_correction'/i);
  assert.match(sql, /create function public\.restore_suspension/i);
});
test("future uploaded dates use the same source-backed correction path", () => {
  const correction = sql.match(/create function public\.correct_suspension_dates[\s\S]*?end \$\$;/i)?.[0] ?? "";
  assert.ok(correction);
  assert.doesNotMatch(correction, /d>\(now\(\) at time zone 'Asia\/Manila'\)::date/);
  assert.match(correction, /suspension_effects[\s\S]*?source_file_id is null/);
  assert.match(correction, /paid_rest_source_live/);
  assert.match(correction, /pg_try_advisory_xact_lock/);
  assert.match(correction, /p_expected_impact/);
  assert.match(readFileSync(new URL("../src/pages/Suspension.tsx", import.meta.url), "utf8"), /correctSuspensionDates/);
});
test("confidential restoration reuses suppression and correction engines with fail-closed scope", () => {
  const deletion = sql.match(/create function public\.delete_suspension[\s\S]*?end \$\$;/i)?.[0] ?? "";
  const restoration = sql.match(/create function public\.restore_suspension[\s\S]*?end \$\$;/i)?.[0] ?? "";
  const listing = sql.match(/create function public\.list_deleted_suspensions[\s\S]*?end \$\$;/i)?.[0] ?? "";
  for (const body of [deletion, restoration, listing]) {
    assert.match(body, /suspension_require_hr\(\)/);
    assert.match(body, /attendance_workspace\(\)/);
    assert.match(body, /attendance_hr_scope\(\)/);
  }
  assert.match(deletion, /correct_suspension_dates\(p_id,v_dates/);
  assert.match(restoration, /suspension_apply_dates\(p_id,s\.employee_id,s\.workspace,v_dates\)/);
  assert.match(restoration, /employment_status='active'/);
  assert.match(restoration, /v_impact is distinct from p_expected_impact/);
  assert.match(restoration, /manual_late/);
  assert.match(restoration, /source_file_id is null or not public\.paid_rest_source_live/);
  assert.match(restoration, /'restore'/);
  assert.match(sql, /where reconciled_at is null do update/i);
  assert.match(sql, /grant execute on function[\s\S]*?public\.restore_suspension/);
  assert.doesNotMatch(sql, /grant (?:select|all) on public\.suspension_effects to authenticated/i);
  assert.match(sql, /and not is_deleted\);/);
  const recycle = readFileSync(new URL("../src/pages/RecycleBin.tsx", import.meta.url), "utf8");
  assert.match(recycle, /role === "HR" && \(\(workspace === "APP" && hrScope === "ITC"\)/);
  assert.match(recycle, /suspensionRestoreImpact\(suspensionRestore\.row\.id\)/);
  assert.match(recycle, /restoreSuspension\(suspensionRestore\.row\.id, suspensionRestore\.reason, suspensionRestore\.impact\)/);
  assert.match(recycle, /<ConfirmModal open=\{!!suspensionRestore\?\.impact\}/);
});
test("Suspension audit payloads are not exposed through permissive legacy audit policies", () => {
  assert.match(sql, /drop policy if exists "audit_logs: authenticated can read" on public\.audit_logs/);
  assert.match(sql, /entity<>'suspension' or \(auth\.uid\(\) is not null and public\.attendance_role\(\)='HR'/);
  assert.match(sql, /\(payload->>'hr_scope'\)=public\.attendance_hr_scope\(\)/);
  assert.match(sql, /workspace=public\.attendance_workspace\(\)/);
  assert.match(sql, /for insert to authenticated with check \(workspace in \('APP','WAIS'\) and entity<>'suspension'\)/);
});
test("effect ledger covers saved rows and later suppressed uploads with source evidence", () => {
  assert.match(sql, /create table public\.suspension_effects/i);
  for (const table of ["absences", "late_records", "generated_undertimes", "half_day_records"]) {
    assert.match(sql, new RegExp(`suspension_record_effect\\(v_date_id,'${table}',to_jsonb\\(`));
    assert.match(sql, new RegExp(`create trigger zz0_suspension_[\\w]+_guard before insert or update on public\\.${table}`));
  }
  assert.match(sql, /suspension_record_effect\(v_date_id,tg_table_name,to_jsonb\(new\),'prevented'\)/i);
  assert.match(sql, /public\.paid_rest_source_live\(s\.workspace,\s*fx\.original_row\|\|jsonb_build_object\('employee_id',s\.employee_id\)\)/i);
  assert.match(sql, /Missing original attendance provenance on %; manual HR resolution required/i);
  assert.match(sql, /m\.checkout_source='manual' or m\.first_in_source='manual'/i);
  assert.match(sql, /perform 1 from public\.uploaded_files f[\s\S]*?order by f\.id for share/i);
  assert.match(sql, /pg_try_advisory_xact_lock/i);
  assert.match(sql, /where suspension_date_id=sd\.id\s+and reconciled_at is null/i);
});
test("future-date removal and cancellation lock affected days before checking unreconciled effects", () => {
  const save = sql.match(/create function public\.save_suspension[\s\S]*?end \$\$;/i)?.[0] ?? "";
  const cancel = sql.match(/create function public\.cancel_suspension[\s\S]*?end \$\$;/i)?.[0] ?? "";
  assert.match(save, /union select sd\.work_date from public\.suspension_dates sd/);
  for (const body of [save, cancel]) {
    const lock = body.indexOf("pg_try_advisory_xact_lock(hashtextextended('suspension:'");
    const effect = body.indexOf("fx.reconciled_at is null");
    const cancelDate = body.indexOf("update public.suspension_dates set state='cancelled'");
    assert.ok(lock >= 0 && effect > lock && cancelDate > effect);
    assert.match(body, /Future dates with attendance effects require authorized source-backed recovery/);
  }
});
test("UUID identity selection uses supported UUID array aggregation", () => {
  const guard = sql.match(/create function public\.suspension_generated_guard[\s\S]*?end \$\$;/i)?.[0] ?? "";
  assert.match(guard, /\(array_agg\(e\.id order by e\.id\)\)\[1\]/);
  assert.doesNotMatch(guard, /min\(e\.id\)/);
});
test("MAIN suspension snapshot follows the current uploaded source even when all metrics are zero", () => {
  const classifier = sql.match(/create function public\.suspension_main_daily_classification[\s\S]*?end \$\$;/i)?.[0] ?? "";
  assert.match(classifier, /new\.source_file_id is distinct from old\.source_file_id/);
  assert.match(classifier, /'source_file_id',new\.source_file_id/);
  assert.match(classifier, /v_original->>'source_file_id' is distinct from old\.source_file_id::text/);
  assert.match(classifier, /from public\.uploaded_files f where f\.id=old\.source_file_id[\s\S]*?not f\.is_deleted/);
  assert.match(classifier, /Current MAIN attendance provenance unavailable/);
});
test("initial save rejects manual MAIN corrections before applying suspension", () => {
  const save = sql.match(/create function public\.save_suspension[\s\S]*?end \$\$;/i)?.[0] ?? "";
  const guard = save.indexOf("Manual MAIN punch correction on %");
  assert.ok(guard > save.indexOf("impact:=public.suspension_impact") && guard < save.indexOf("perform public.suspension_apply_dates"));
  assert.match(save, /m\.checkout_source='manual' or m\.first_in_source='manual'[\s\S]*?m\.manual_checkout_by is not null or m\.manual_first_in_by is not null/);
});
test("correction skips only proven newer same-class effects and rejects stale evidence", () => {
  const correction = sql.match(/create function public\.correct_suspension_dates[\s\S]*?end \$\$;/i)?.[0] ?? "";
  assert.match(correction, /other\.table_name=fx\.table_name and other\.source_file_id=v_latest_source/);
  assert.match(correction, /newer\.uploaded_at>older\.uploaded_at/);
  assert.match(correction, /public\.paid_rest_source_live\(s\.workspace,\s*other\.original_row/);
  assert.match(correction, /m\.source_file_id=newer\.id/);
  assert.match(correction, /f\.uploaded_at>newer\.uploaded_at/);
  assert.match(correction, /Attendance effect supersession unproven/);
  assert.match(correction, /Attendance evidence is no longer current/);
  assert.match(correction, /Attendance source supersession unresolved/);
  assert.doesNotMatch(correction, /then continue; end if;\s*raise exception 'Attendance evidence is no longer current/);
  assert.match(correction, /MAIN punches conflict with suppressed Absence/);
});
test("duplicate normalized names reject legacy NULL employee identities", () => {
  const match = sql.match(/create function public\.suspension_legacy_name_matches[\s\S]*?end \$\$;/i)?.[0] ?? "";
  assert.match(match, /count\(distinct e\.id\),coalesce\(bool_or\(e\.id=p_employee_id\),false\)/);
  assert.match(match, /e\.workspace=p_workspace and not e\.is_deleted/);
  assert.match(match, /e\.hr_scope=case when p_workspace='APP' then 'ITC' else 'MAIN' end/);
  assert.match(match, /e\.full_name\)=public\.employee_name_key\(p_name\)[\s\S]*?e\.attendance_name\)=public\.employee_name_key\(p_name\)/);
  assert.match(match, /if v_intended and v_matches>1 then[\s\S]*?raise exception 'Ambiguous legacy attendance identity/);
  assert.match(match, /return v_intended and v_matches=1/);
  assert.match(sql, /revoke all on function public\.suspension_require_hr\(\),public\.suspension_legacy_name_matches\(uuid,text,text\)/);
});
test("legacy NULL IDs are handled consistently in impact, suppression and guards", () => {
  const impact = sql.match(/create function public\.suspension_impact[\s\S]*?end \$\$;/i)?.[0] ?? "";
  const apply = sql.match(/create function public\.suspension_apply_dates[\s\S]*?end \$\$;/i)?.[0] ?? "";
  const generated = sql.match(/create function public\.suspension_generated_guard[\s\S]*?end \$\$;/i)?.[0] ?? "";
  const manual = sql.match(/create function public\.suspension_manual_exception_guard[\s\S]*?end \$\$;/i)?.[0] ?? "";
  for (const body of [impact, apply]) {
    for (const name of ["a.employee_name", "l.employee_name", "u.employee_name"]) {
      assert.ok(body.includes(`suspension_legacy_name_matches(p_employee_id,${body === impact ? "v_workspace" : "p_workspace"},${name})`), name);
    }
    assert.doesNotMatch(body, /employee_id is null and exists\(select 1 from public\.employees e/);
  }
  assert.match(generated, /tg_table_name in \('absences','late_records','generated_undertimes'\)/);
  assert.match(generated, /count\(distinct e\.id\)/);
  assert.match(generated, /if v_matches>1 then/);
  assert.match(manual, /if tg_table_name='manual_undertimes' then v_employee:=new\.employee_id/);
  assert.match(manual, /sd\.employee_id=v_employee or \(v_employee is null and[\s\S]*?suspension_legacy_name_matches/);
});
