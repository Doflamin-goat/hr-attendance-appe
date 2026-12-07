import { supabase } from "../lib/supabase";
import { addDays, birthdayDay, manilaStamp, sortEvents, type CalendarCategory, type CalendarEvent } from "../utils/calendarModel";

export type CalendarScope = { workspace: "APP" | "WAIS"; hrScope: "ITC" | "MAIN" };
export type CalendarEmployee = { id: string; name: string; department: string; company: string; photoPath: string | null };
export type CalendarSource = "Leave" | "Service" | "Birthday" | "Manual";
export type CalendarLoad = { events: CalendarEvent[]; employees: CalendarEmployee[]; errors: Partial<Record<CalendarSource,string>>; manualAvailable: boolean };
const db = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase; };
const rows = async (query: PromiseLike<{data: unknown[] | null; error: {message:string} | null}>) => { const {data,error}=await query; if(error) throw new Error(error.message); return (data??[]) as Record<string,unknown>[]; };
const str = (value: unknown) => value == null ? "" : String(value);
const dateTime = (value: string) => { const local=manilaStamp(value); return local; };
const namesFor = (ids: string[], people: CalendarEmployee[]) => ids.map(id=>people.find(person=>person.id===id)?.name).filter((name):name is string=>Boolean(name));

export async function loadCalendar(scope: CalendarScope, start: string, end: string): Promise<CalendarLoad> {
  const client=db();
  const employeeQuery=rows(client.from("employees").select("id, full_name, department, employer, profile_photo_path, birth_date, employment_status").eq("workspace",scope.workspace).eq("hr_scope",scope.hrScope).eq("is_deleted",false));
  const leaveBase=client.from("leave_requests").select("id,employee_id,employee_name,leave_date,start_time,end_time,duration_minutes,status,leave_type,reason,is_deleted,deleted_reason").eq("workspace",scope.workspace).gte("leave_date",start).lte("leave_date",end);
  const leaveQuery=rows(leaveBase.eq("is_deleted",false));
  const serviceQuery=rows(client.from("service_events").select("id,service_ref,service_start,service_end,client,location,purpose,remarks,status").eq("workspace",scope.workspace).eq("is_deleted",false).lte("service_start",`${end}T15:59:59.999Z`).or(`service_end.gte.${addDays(start,-1)}T16:00:00Z,service_end.is.null`));
  const manualQuery=rows(client.from("calendar_events").select("*, calendar_event_participants(employee_id)").eq("workspace",scope.workspace).eq("hr_scope",scope.hrScope).eq("is_deleted",false).lte("start_date",end).gte("end_date",start));
  const settled=await Promise.allSettled([employeeQuery,leaveQuery,serviceQuery,manualQuery]);
  const sources:CalendarSource[]=["Birthday","Leave","Service","Manual"];
  const errors:CalendarLoad["errors"]={};
  const get=(index:number) => { const result=settled[index]; if(result.status==="fulfilled") return result.value; errors[sources[index]]=result.reason instanceof Error?result.reason.message:"Unable to load records"; return []; };
  const employeeRows=get(0);
  const employees=employeeRows.map(row=>({id:str(row.id),name:str(row.full_name),department:str(row.department),company:str(row.employer),photoPath:row.profile_photo_path?str(row.profile_photo_path):null}));
  const events:CalendarEvent[]=[];
  for(const row of get(1)) { const status=str(row.status); if(!(["pending","approved"].includes(status))) continue; const date=str(row.leave_date); const type:CalendarCategory=row.leave_type==="VL"?"VL":"SIL"; events.push({id:`leave:${row.id}`,category:type,title:`${str(row.employee_name)} - ${type} Leave`,startDate:date,endDate:date,startTime:str(row.start_time).slice(0,5),endTime:str(row.end_time).slice(0,5),allDay:false,notes:`${str(row.reason)} - ${Number(row.duration_minutes)} minutes`,status,people:[str(row.employee_name)],employeeIds:[str(row.employee_id)],sourceId:str(row.id),sourceRoute:"/leave"}); }
  const serviceRows=get(2);
  const serviceIds=serviceRows.map(row=>str(row.id));
  let serviceLinks:Record<string,unknown>[]=[];
  if(serviceIds.length) { try { serviceLinks=await rows(client.from("service_event_employees").select("service_event_id,employee_id").eq("workspace",scope.workspace).in("service_event_id",serviceIds)); } catch(error) { errors.Service=error instanceof Error?error.message:"Unable to load Service assignments"; } }
  for(const row of serviceRows) { const status=str(row.status); if(status==="cancelled") continue; const first=dateTime(str(row.service_start)); const last=row.service_end?dateTime(str(row.service_end)):{date:end,time:""}; const ids=serviceLinks.filter(link=>str(link.service_event_id)===str(row.id)).map(link=>str(link.employee_id)); events.push({id:`service:${row.id}`,category:"Service",title:`${str(row.service_ref)} - ${str(row.client)}`,startDate:first.date,endDate:last.date,startTime:first.time,endTime:last.time,allDay:false,location:str(row.location),notes:[str(row.purpose),str(row.remarks)].filter(Boolean).join(" - "),status,people:namesFor(ids,employees),employeeIds:ids,sourceId:str(row.id),sourceRoute:"/service"}); }
  for(const row of employeeRows) if(row.birth_date&&row.employment_status==="active") for(let year=Number(start.slice(0,4));year<=Number(end.slice(0,4));year++){ const date=birthdayDay(str(row.birth_date),year); if(date>=start&&date<=end) events.push({id:`birthday:${row.id}:${year}`,category:"Birthday",title:`${str(row.full_name)}'s birthday`,startDate:date,endDate:date,allDay:true,people:[str(row.full_name)],employeeIds:[str(row.id)],sourceId:str(row.id),sourceRoute:`/employees/${row.id}`}); }
  for(const row of get(3)) { const ids=(Array.isArray(row.calendar_event_participants)?row.calendar_event_participants:[]).map((link:unknown)=>str((link as Record<string,unknown>).employee_id)); events.push({id:`manual:${row.id}`,category:str(row.category) as CalendarCategory,title:str(row.title),startDate:str(row.start_date),endDate:str(row.end_date),startTime:row.start_time?str(row.start_time).slice(0,5):undefined,endTime:row.end_time?str(row.end_time).slice(0,5):undefined,allDay:row.all_day===true,location:str(row.location),notes:str(row.notes),people:namesFor(ids,employees),employeeIds:ids,manual:true,ownerId:str(row.created_by),sourceId:str(row.id),participantMode:str(row.participant_mode),participantValue:str(row.participant_value),applicantName:str(row.applicant_name),positionApplied:str(row.position_applied)}); }
  return {events:sortEvents(events.map((event) => ({...event,workspace:scope.workspace}))),employees,errors,manualAvailable:!errors.Manual};
}

export type CalendarEventInput = { id?:string; title:string; category:string; startDate:string; endDate:string; allDay:boolean; startTime?:string; endTime?:string; location?:string; notes?:string; applicantName?:string; positionApplied?:string; participantMode:string; participantValue?:string; employeeIds:string[] };
export async function saveCalendarEvent(input:CalendarEventInput) { const {error}=await db().rpc("save_calendar_event",{p_id:input.id??null,p_title:input.title,p_category:input.category,p_start_date:input.startDate,p_end_date:input.endDate,p_all_day:input.allDay,p_start_time:input.allDay?null:input.startTime,p_end_time:input.allDay?null:input.endTime,p_location:input.location||null,p_notes:input.notes||null,p_applicant_name:input.applicantName||null,p_position_applied:input.positionApplied||null,p_participant_mode:input.participantMode,p_participant_value:input.participantValue||null,p_employee_ids:input.employeeIds}); if(error) throw new Error(error.message); }
export async function deleteCalendarEvent(id:string) { const {error}=await db().rpc("delete_calendar_event",{p_id:id}); if(error) throw new Error(error.message); }
