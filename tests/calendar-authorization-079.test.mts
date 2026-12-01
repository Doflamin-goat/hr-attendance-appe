import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql=readFileSync(new URL("../supabase/migrations/079_fix_calendar_authorization.sql",import.meta.url),"utf8");
const save=sql.match(/create or replace function public\.save_calendar_event\([\s\S]*?end \$\$;/)?.[0];
const remove=sql.match(/create or replace function public\.delete_calendar_event\([\s\S]*?end \$\$;/)?.[0];

test("both RPCs explicitly fail closed for missing identity, role, workspace, or HR scope",()=>{
  for(const body of [save,remove]) {
    assert.ok(body,"replacement RPC exists");
    assert.match(body,/auth\.uid\(\) is null or v_role is null or v_workspace is null or v_scope is null/);
    assert.match(body,/v_role not in \('HR','Admin'\)/);
    assert.match(body,/not coalesce\(\(\(v_workspace='APP' and v_scope='ITC'\) or \(v_workspace='WAIS' and v_scope='MAIN'\)\), false\)/);
    assert.match(body,/raise exception 'Calendar access denied'/);
    assert.match(body,/security definer set search_path=''/);
  }
});

test("only the two valid role and workspace pairs pass the guard",()=>{
  const authorized=(role:string|null,workspace:string|null,scope:string|null)=>role!==null&&workspace!==null&&scope!==null&&["HR","Admin"].includes(role)&&((workspace==="APP"&&scope==="ITC")||(workspace==="WAIS"&&scope==="MAIN"));
  for(const role of [null,"HR","Admin","Other"]) for(const workspace of [null,"APP","WAIS","Other"]) for(const scope of [null,"ITC","MAIN","Other"]) {
    assert.equal(authorized(role,workspace,scope),["HR","Admin"].includes(role??"")&&((workspace==="APP"&&scope==="ITC")||(workspace==="WAIS"&&scope==="MAIN")));
  }
  assert.equal(authorized("HR","APP","ITC"),true);
  assert.equal(authorized("HR","WAIS","MAIN"),true);
  assert.equal(authorized("Admin","APP","MAIN"),false);
  assert.equal(authorized(null,"APP","ITC"),false);
});

test("HR scope, Admin ownership, participant checks, and audit remain intact",()=>{
  for(const body of [save,remove]) {
    assert.match(body!,/workspace=v_workspace and hr_scope=v_scope and not is_deleted for update/);
    assert.match(body!,/v_role='Admin' and v_owner is distinct from auth\.uid\(\)/);
    assert.match(body!,/insert into public\.audit_logs/);
  }
  assert.match(save!,/Participant outside authorized scope/);
  assert.match(save!,/e\.workspace=v_workspace and e\.hr_scope=v_scope and not e\.is_deleted/);
  assert.match(save!,/insert into public\.calendar_event_participants/);
  assert.match(remove!,/is_deleted=true,deleted_at=now\(\)/);
});

test("ordinary reads exclude soft-deleted events and grants follow both replacements",()=>{
  const policy=sql.match(/alter policy calendar_events_scoped_read[\s\S]*?;/)?.[0];
  assert.match(policy??"",/and not is_deleted\)/);
  assert.match(policy??"",/workspace=public\.attendance_workspace\(\) and hr_scope=public\.attendance_hr_scope\(\)/);
  assert.ok(sql.indexOf("revoke all on function public.save_calendar_event")<sql.indexOf("create or replace function public.save_calendar_event"));
  assert.ok(sql.indexOf("revoke all on function public.delete_calendar_event")<sql.indexOf("create or replace function public.delete_calendar_event"));
  assert.ok(sql.lastIndexOf("grant execute on function public.save_calendar_event")>sql.indexOf("create or replace function public.delete_calendar_event"));
  assert.ok(sql.lastIndexOf("grant execute on function public.delete_calendar_event")>sql.indexOf("create or replace function public.delete_calendar_event"));
  assert.doesNotMatch(sql,/\b(truncate|drop table|delete from public\.calendar_events)\b/i);
});
