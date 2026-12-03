export type PersonalTask = {
  id: string;
  title: string;
  description: string;
  dueDate: string;
  dueTime: string;
  completed: boolean;
  createdAt: string;
};

const prefix = "personal-tasks:v1:";
export const personalTaskKey = (accountId: string, workspace: string) => `${prefix}${encodeURIComponent(accountId)}:${encodeURIComponent(workspace)}`;

export const readPersonalTasks = (key: string): PersonalTask[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((task): task is PersonalTask => Boolean(task && typeof task.id === "string" && typeof task.title === "string" && typeof task.completed === "boolean" && typeof task.createdAt === "string" && typeof task.description === "string" && typeof task.dueDate === "string" && typeof task.dueTime === "string"));
  } catch { return []; }
};

export const writePersonalTasks = (key: string, tasks: PersonalTask[]) => {
  try { localStorage.setItem(key, JSON.stringify(tasks)); return true; } catch { return false; }
};

export const personalTaskCounts = (tasks: PersonalTask[], today: string) => ({
  done: tasks.filter(task => task.completed).length,
  dueSoon: tasks.filter(task => !task.completed && task.dueDate && task.dueDate <= today).length,
  later: tasks.filter(task => !task.completed && (!task.dueDate || task.dueDate > today)).length,
});
