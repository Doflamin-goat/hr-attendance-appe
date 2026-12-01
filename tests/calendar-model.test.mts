import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addDays, birthdayDay, categories, categoryClass, displayCategory, eventDates, formatCalendarTime, manualCategories, monday, monthGrid, onDate, rangeForView, sortEvents } from "../src/utils/calendarModel.ts";

test("Monday-first month, week and agenda ranges cross month/year boundaries",()=>{
  assert.equal(monthGrid("2027-01-15")[0],"2026-12-28");
  assert.equal(monthGrid("2027-01-15").length,35);
  assert.equal(monthGrid("2027-01-15").at(-1),"2027-01-31");
  assert.equal(monthGrid("2026-08-15").length,42);
  assert.equal(monthGrid("2027-02-15").length,28);
  assert.equal(monday("2027-01-01"),"2026-12-28");
  assert.deepEqual(rangeForView("2027-01-01","week"),{start:"2026-12-28",end:"2027-01-03"});
  assert.equal(rangeForView("2027-01-01","agenda").end,"2027-01-30");
  assert.equal(addDays("2028-02-28",1),"2028-02-29");
});
test("multi-day event appears on every applicable date and chronological ordering is stable",()=>{
  const event={id:"x",category:"Service" as const,title:"Service",startDate:"2027-01-31",endDate:"2027-02-02",allDay:false};
  assert.deepEqual(eventDates(event,"2027-02-01","2027-02-28"),["2027-02-01","2027-02-02"]);
  assert.equal(onDate(event,"2027-02-01"),true);
  assert.equal(onDate(event,"2027-02-03"),false);
  assert.equal(sortEvents([{...event,id:"b",startTime:"11:00"},{...event,id:"a",startTime:"09:00"}])[0].id,"a");
});
test("birthday recurrence never exposes birth year and handles February 29",()=>{
  assert.equal(birthdayDay("1996-02-29",2027),"2027-02-28");
  assert.equal(birthdayDay("1996-02-29",2028),"2028-02-29");
});
test("Calendar sources are scoped and automatic records stay separate from manual persistence",()=>{
  const service=readFileSync(new URL("../src/services/calendarService.ts",import.meta.url),"utf8");
  for(const table of ["leave_requests","service_events","employees","calendar_events"]) assert.match(service,new RegExp(`from\\("${table}"\\)`));
  for(const table of ["paid_rest_records","date_exemption_rules"]) assert.doesNotMatch(service,new RegExp(`from\\("${table}"\\)`));
  assert.match(service,/\.eq\("workspace",scope\.workspace\)/);
  assert.match(service,/\.eq\("hr_scope",scope\.hrScope\)/);
  assert.match(service,/status==="cancelled"/);
  assert.match(service,/\["pending","approved"\]/);
  assert.match(service,/rpc\("save_calendar_event"/);
});
test("seven visible categories share one color mapping, while stored legacy types remain hidden",()=>{
  assert.deepEqual(categories,["Leave","Service","Birthday","Meeting","Interview","Company Event","Holiday"]);
  assert.deepEqual(manualCategories,["Meeting","Interview","Company Event","Holiday"]);
  assert.equal(displayCategory("SIL"),"Leave");
  assert.equal(displayCategory("VL"),"Leave");
  assert.equal(categoryClass("SIL"),categoryClass("VL"));
  assert.equal(categoryClass("Company Event"),"cal-company-event");
  for(const category of ["Paid Rest","Exemption","Training","Others"] as const) assert.equal(displayCategory(category),null);
});
test("Calendar time labels use 12-hour formatting without changing stored times",()=>{
  assert.equal(formatCalendarTime("00:00"),"12:00 AM");
  assert.equal(formatCalendarTime("09:05"),"9:05 AM");
  assert.equal(formatCalendarTime("12:00"),"12:00 PM");
  assert.equal(formatCalendarTime("14:00"),"2:00 PM");
  assert.equal(formatCalendarTime("16:00:00"),"4:00 PM");
});
test("Calendar presentation omits removed controls and internal references",()=>{
  const page=readFileSync(new URL("../src/pages/Calendar.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../src/pages/calendar.css",import.meta.url),"utf8");
  assert.doesNotMatch(page,/cal-filter-row|Show history|Reference: \{details\.sourceId\}/);
  assert.doesNotMatch(page,/[âÂ]/);
  assert.match(page,/categoryClass\(event\.category\)/);
  assert.match(page,/formatCalendarTime\(event\.startTime\)/);
  assert.doesNotMatch(css,/\.cal-event\{--cal-color:#64748b|\.cal-agenda-row\{--cal-color:#64748b/);
  assert.match(css,/\.cal-leave\{--cal-color:/);
  assert.match(css,/\.cal-event-text\{display:-webkit-box/);
});
test("migration enforces scoped reads, scoped participants, ownership, audit and soft deletion",()=>{
  const sql=readFileSync(new URL("../supabase/migrations/078_calendar_events.sql",import.meta.url),"utf8");
  assert.match(sql,/calendar_events enable row level security/);
  assert.match(sql,/calendar_event_participants enable row level security/);
  assert.match(sql,/v_workspace:=public\.attendance_workspace\(\)/);
  assert.match(sql,/v_scope:=public\.attendance_hr_scope\(\)/);
  assert.match(sql,/v_owner<>auth\.uid\(\)/);
  assert.match(sql,/Participant outside authorized scope/);
  assert.match(sql,/insert into public\.audit_logs/);
  assert.match(sql,/is_deleted=true,deleted_at=now\(\)/);
  assert.doesNotMatch(sql,/grant (insert|update|delete) on public\.calendar_events/);
});
