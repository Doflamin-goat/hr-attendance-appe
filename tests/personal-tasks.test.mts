import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { personalTaskCounts, personalTaskKey, readPersonalTasks, writePersonalTasks, type PersonalTask } from "../src/utils/personalTasks.ts";

const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => { memory.set(key, value); },
}, configurable: true });

test("personal tasks persist under separate account and workspace keys", () => {
  const first = personalTaskKey("hr-one", "APP");
  const second = personalTaskKey("hr-two", "APP");
  const wais = personalTaskKey("hr-one", "WAIS");
  const task: PersonalTask = { id: "t1", title: "Personal reminder", description: "", dueDate: "2026-12-03", dueTime: "", completed: false, createdAt: "2026-12-02T00:00:00Z" };
  assert.equal(writePersonalTasks(first, [task]), true);
  assert.deepEqual(readPersonalTasks(first), [task]);
  assert.deepEqual(readPersonalTasks(second), []);
  assert.deepEqual(readPersonalTasks(wais), []);
  assert.deepEqual(personalTaskCounts([task], "2026-12-02"), { done: 0, dueSoon: 0, later: 1 });
  const completed = { ...task, completed: true };
  writePersonalTasks(first, [completed]);
  assert.deepEqual(personalTaskCounts(readPersonalTasks(first), "2026-12-02"), { done: 1, dueSoon: 0, later: 0 });
  writePersonalTasks(first, []);
  assert.deepEqual(readPersonalTasks(first), []);
});

test("task UI is independent of HR records and retains checklist controls", () => {
  const source = readFileSync(new URL("../src/components/dashboard/PersonalTasks.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /listLeaveRequests|listServiceEvents|memoAlerts|lateRecords|exemptions|navigate\(/);
  for (const label of ["New Task", "Edit Task", "Delete task?", "View All Tasks", "Add Task", "Due Soon"]) assert.match(source, new RegExp(label.replace("?", "\\?")));
  assert.match(source, /ordered\.slice\(0, 5\)/);
  assert.match(source, /motion-reduce:transition-none/);
});
