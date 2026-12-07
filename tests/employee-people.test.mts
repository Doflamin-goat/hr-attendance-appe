import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { employeeCompanyDistribution, employeeDirectoryDistribution, employeePage } from "../src/utils/employeeDirectory.ts";
import { rankComboboxOptions } from "../src/utils/comboboxSearch.ts";
import { leaveBucketTotals, LEAVE_NORMALIZED_DAY_UNITS } from "../src/utils/leaveRules.ts";
const root = new URL("../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path,root),"utf8");
const emp = (id:string, employer:"APP"|"WAIS"|"WATTS APP"|"M2B", inactive=false) => ({id,employer,employmentStatus:inactive?"inactive" as const:"active" as const,isDeleted:false});
test("distribution uses distinct employee IDs and company affiliation",()=>{
  const result=employeeDirectoryDistribution([emp("1","APP"),emp("1","APP"),emp("2","WAIS"),emp("3","M2B"),emp("4","WATTS APP"),emp("5","APP",true)]);
  assert.deepEqual(result,{total:5,app:2,wais:2,inactive:1});
});
test("MAIN company distribution uses actual employer names and deduplicated headcount",()=>{
  assert.deepEqual(employeeCompanyDistribution([emp("1","WATTS APP"),emp("1","WATTS APP"),emp("2","M2B"),emp("3","M2B",true)]), [
    {name:"M2B",count:1,percentage:33}, {name:"WATTS APP",count:1,percentage:33},
  ]);
  assert.deepEqual(employeeCompanyDistribution([]), []);
  assert.deepEqual(employeeCompanyDistribution([emp("1","WATTS APP"),emp("2","M2B")], 4).map(({percentage})=>percentage), [25,25]);
});
test("pagination clamps page after filtering and supports 10/25/50",()=>{
  const rows=Array.from({length:27},(_,i)=>i+1);
  assert.deepEqual(employeePage(rows,1,10).rows,rows.slice(0,10));
  assert.deepEqual(employeePage(rows,2,25).rows,rows.slice(25));
  assert.equal(employeePage(rows,3,50).currentPage,1);
  assert.equal(employeePage(rows.slice(0,2),3,10).last,2);
});
test("ranked employee search finds job title, department, position and identifier",()=>{
  const rows=[{label:"A Cruz Engineer Field ITC E-001"},{label:"B Reyes Clerk Office WAIS E-002"}];
  assert.equal(rankComboboxOptions(rows,"engineer field")[0].label,rows[0].label);
  assert.equal(rankComboboxOptions(rows,"e-002")[0].label,rows[1].label);
});
test("profile balances preserve SIL/VL independence and missing VL entitlement",()=>{
  const rows=[{leaveDate:"2026-11-02",startTime:"08:00",endTime:"17:00",durationMinutes:480,status:"approved" as const,leaveType:"SIL" as const}];
  const sil=leaveBucketTotals(rows,2026,"SIL",0,null);
  const vl=leaveBucketTotals(rows,2026,"VL",0,null);
  assert.equal(sil.remainingUnits,4*LEAVE_NORMALIZED_DAY_UNITS);
  assert.equal(vl.entitled,false);
  assert.equal(vl.approvedUnits,0);
});
test("profile route and action permissions are scoped",()=>{
  const routes=source("src/app/routes.tsx");
  const directory=source("src/pages/EmployeesPage.tsx");
  const profile=source("src/pages/EmployeeProfilePage.tsx");
  assert.ok(routes.includes('path: "employees/:id"'));
  assert.ok(routes.includes('allowedRoles={["Admin", "HR"]}'));
  assert.match(directory, /<RowActionMenu[\s\S]*?!readOnly && row\.employee/);
  assert.ok(profile.includes('item.id === id && (role === "Admin" || item.hrScope === hrScope)'));
  assert.ok(profile.includes("employeeId===employee.id"));
});
test("theme reveal uses reduced-motion fallback and ends after transition",()=>{
  const theme=source("src/context/ThemeContext.tsx");
  assert.match(theme,/prefers-reduced-motion: reduce/);
  assert.match(theme,/startViewTransition/);
  assert.match(theme,/transition.finished/);
});
