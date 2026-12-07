import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { featureReleases } from "../src/config/featureReleases.ts";
import { badgeStorageKey, featureAvailable, firstSeenBadge, manilaDate, millisecondsUntilBadgeExpiry } from "../src/utils/newFeatureBadges.ts";
import { groupDepartments } from "../src/utils/departments.ts";
import { readPreferences, preferenceKey } from "../src/utils/preferences.ts";
import { formatPreferredDate, formatPreferredTime } from "../src/utils/displayPreferences.ts";

const source=(path:string)=>readFileSync(new URL(`../${path}`,import.meta.url),"utf8");
const store=()=>{const map=new Map<string,string>();return {getItem:(key:string)=>map.get(key)??null,setItem:(key:string,value:string)=>{map.set(key,value);}};};
test("four configured badges become available in production only on authorized menus",()=>{
  assert.deepEqual(featureReleases.map(f=>f.id),["calendar","departments","settings","suspension"]);
  for(const feature of featureReleases){assert.equal(featureAvailable(feature),true);}
  assert.equal(featureAvailable({...featureReleases[0],releasedAt:"2099-01-01T00:00:00Z"}),false);
});
test("first authorized availability persists across reloads and expires after exactly 24 hours",()=>{
  const feature=featureReleases[0];const storage=store();
  const monday=new Date("2026-11-30T03:00:00Z");const late=new Date("2026-12-01T02:59:59Z");const tuesday=new Date("2026-12-01T03:00:00Z");
  assert.equal(manilaDate(monday),"2026-11-30");
  assert.equal(firstSeenBadge(feature,"hr",false,storage,monday),false);
  assert.equal(storage.getItem(badgeStorageKey("hr",feature)),null);
  assert.equal(firstSeenBadge(feature,"hr",true,storage,monday),true);
  assert.equal(storage.getItem(badgeStorageKey("hr",feature)),monday.toISOString());
  assert.equal(firstSeenBadge(feature,"hr",true,storage,late),true);
  assert.equal(firstSeenBadge(feature,"hr",true,storage,tuesday),false);
  assert.equal(millisecondsUntilBadgeExpiry(feature,"hr",storage,late),1000);
});
test("account and release histories stay independent while deployment keeps the timer",()=>{
  const f={...featureReleases[1],releasedAt:"2026-11-01T00:00:00Z"};const storage=store();const now=new Date("2026-11-30T04:00:00Z");
  assert.equal(firstSeenBadge(f,"hr",true,storage,now),true);
  assert.equal(firstSeenBadge(f,"admin",true,storage,now),true);
  assert.equal(firstSeenBadge(f,"hr",true,storage,now),true);
  assert.equal(firstSeenBadge(f,"hr",true,storage,new Date(now.getTime()+86400000)),false);
  assert.equal(firstSeenBadge({...f,releaseId:"departments-v2"},"hr",true,storage,now),true);
});
test("legacy date-only history cannot be extended by the upgrade",()=>{
  const feature=featureReleases[0];const storage=store();
  storage.setItem(`watts.feature-first-seen.v1:dev:hr:${feature.id}:${feature.releaseId}`,"2026-11-30");
  assert.equal(firstSeenBadge(feature,"hr",true,storage,new Date("2026-12-01T00:00:00Z")),false);
  assert.equal(storage.getItem(badgeStorageKey("hr",feature)),"2026-11-29T16:00:00.000Z");
});
test("departments use actual employer for company counts without changing workspace membership",()=>{
  const people=[{id:"1",department:"Operations",workspace:"APP",employer:"WAIS",employmentStatus:"active",isDeleted:false},{id:"2",department:null,workspace:"WAIS",employer:"APP",employmentStatus:"inactive",isDeleted:false},{id:"3",department:"Operations",workspace:"WAIS",employer:"APP",employmentStatus:"active",isDeleted:false},{id:"4",department:"Operations",workspace:"APP",employer:"WAIS",employmentStatus:"active",isDeleted:false}];
  const groups=groupDepartments(people as Parameters<typeof groupDepartments>[0]);
  assert.equal(groups.length,2);assert.equal(groups[0].active.length,3);assert.deepEqual(groups[0].companyCounts,{APP:1,WAIS:2});assert.equal(groups[1].name,"Unassigned");assert.deepEqual(groups[1].companyCounts,{});
  assert.equal(groups[0].employees.find(employee=>employee.id==="1")?.workspace,"APP");
  const main=groupDepartments([{id:"5",department:"Operations",workspace:"WAIS",employer:"WATTS APP",employmentStatus:"active",isDeleted:false},{id:"6",department:"Operations",workspace:"WAIS",employer:"M2B",employmentStatus:"active",isDeleted:false}] as Parameters<typeof groupDepartments>[0]);
  assert.deepEqual(main[0].companyCounts,{"WATTS APP":1,M2B:1});
});
test("department records are ID linked and protected routes stay scoped",()=>{
  const profile=source("src/pages/DepartmentProfilePage.tsx");const routes=source("src/app/routes.tsx");
  assert.match(profile,/ids\.has\(r\.employeeId\)/);assert.match(profile,/recordWorkspaces\.map\(scope=>listServiceEvents\(scope\)\)/);
  assert.match(profile,/adminOffice==="all"\|\|e\.workspace===adminOffice/);
  assert.match(routes,/path: "departments".*allowedRoles=\{\["Admin", "HR"\]\}/);
  assert.match(routes,/path: "settings".*allowedRoles=\{\["Admin", "HR"\]\}/);
});
test("Settings About presents verified system, privacy, creator and support information directly",()=>{
  const settings=source("src/pages/SettingsPage.tsx");
  for(const heading of ["System capabilities","Privacy and confidentiality","Creator and support"]) assert.match(settings,new RegExp(heading));
  assert.match(settings,/Created and developed by Nathaniel for APP Electric Corporation/);
  assert.match(settings,/contact the WATTS APP system administrator/);
  assert.doesNotMatch(settings,/<Link to="\/(about|privacy|contact)"/);
});
test("preferences are account scoped, recover from corrupt storage, and format displays only",()=>{
  const storage=store();storage.setItem(preferenceKey("hr"),JSON.stringify({rows:25,dateFormat:"day-first",timeFormat:"24",animations:false,sidebar:"collapsed"}));
  assert.equal(readPreferences("hr",storage).rows,25);assert.equal(readPreferences("admin",storage).rows,10);
  assert.equal(formatPreferredDate("2026-11-28","day-first"),"28 Nov 2026");
  assert.equal(formatPreferredTime("08:00","24"),"08:00");
  storage.setItem(preferenceKey("hr"),"{broken");assert.equal(readPreferences("hr",storage).rows,10);
});
test("reset preferences keeps first-seen badge history",()=>{
  const storage=store();const feature=featureReleases[2];const monday=new Date("2026-11-30T04:00:00Z");
  firstSeenBadge(feature,"hr",true,storage,monday);
  storage.setItem(preferenceKey("hr"),JSON.stringify({rows:50}));
  storage.setItem(preferenceKey("hr"),JSON.stringify({rows:10}));
  assert.equal(firstSeenBadge(feature,"hr",true,storage,new Date("2026-12-01T04:00:00Z")),false);
});
