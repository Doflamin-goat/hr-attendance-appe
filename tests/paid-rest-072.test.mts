import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("src/pages/PaidRest.tsx");
const halfDay = read("src/pages/HalfDay.tsx");
const service = read("src/services/paidRestService.ts");
const migration = read("supabase/migrations/072_paid_rest_cancel_and_display.sql");

test("applied migrations 069 through 071 remain unchanged", () => {
  const hash = (name: string) => createHash("sha256").update(read(`supabase/migrations/${name}`)).digest("hex").toUpperCase();
  assert.equal(hash("069_paid_rest.sql"), "C4C5CA943E98E1EAD83E075B378538FD3B9832D56118C0DD41147B2777B91BA5");
  assert.equal(hash("070_paid_rest_attendance_classification.sql"), "474B1651AB51EFD75C6E2199BB30BE51F526147F156AA214B174324937F937F4");
  assert.equal(hash("071_paid_rest_halfday_reconciliation.sql"), "B690E4E03288B5A45002D7E461220848FFE149DDF964848D9473279FF22DC202");
});

test("Paid Rest groups active employees by Service/date and hides cancelled rows", () => {
  assert.match(page, /record\.status !== "active"\) continue/);
  assert.match(page, /record\.serviceEventId}:\$\{record\.restDate}/);
  assert.match(page, /visible\.map\(\(\{ key, members, first \}\)/);
  assert.match(page, /members\.map\(row => row\.employeeId\)/);
  assert.match(page, /EmployeeAvatar employeeId=\{row\.employeeId\}/);
  assert.match(page, /\+\$\{more} more/);
  assert.match(page, /Cancel Paid Rest\?/);
  assert.doesNotMatch(page, />Revoke<|>Revoked</);
});

test("linked APP Half-Day suppresses generic warning while WAIS review remains", () => {
  assert.match(service, /from\("half_day_records"\)[\s\S]*?paid_rest_id/);
  assert.match(page, /row\.afternoonReviewRequired && \(workspace === "WAIS" \|\| !linkedHalfDays\.has\(row\.id\)\)/);
  assert.match(page, /HR review needed for afternoon attendance/);
});

test("Half-Day resolves Service reference without rendering the Paid Rest UUID", () => {
  assert.match(service, /select\("id, service_events\(service_ref\)"\)/);
  assert.match(halfDay, /Paid Rest Service/);
  assert.match(halfDay, /paidRestServiceRefs\.get\(record\.paidRestId\)/);
  assert.doesNotMatch(halfDay, /\{record\.paidRestId\}<\/dd>/);
});

test("group cancellation retains existing per-employee reconciliation, audit, and HR scope", () => {
  assert.match(migration, /^begin;[\s\S]*commit;\s*$/m);
  assert.match(migration, /perform public\.paid_rest_require_hr\(target\.workspace\)/);
  assert.match(migration, /r\.service_event_id=target\.service_event_id[\s\S]*r\.rest_date=target\.rest_date and r\.status='active'/);
  assert.match(migration, /order by r\.employee_id[\s\S]*perform public\.revoke_paid_rest_record\(member\.id\)/);
  assert.match(migration, /revoke all on function public\.cancel_paid_rest_group\(uuid\) from public, anon, authenticated/);
  assert.match(migration, /grant execute on function public\.cancel_paid_rest_group\(uuid\) to authenticated/);
  assert.match(service, /rpc\("cancel_paid_rest_group", \{ p_id: id \}\)/);
});
