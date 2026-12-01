export type ToastTone = "success" | "error" | "warning" | "info";

export type ToastOptions = {
  tone?: ToastTone;
  title?: string;
  description?: string;
  duration?: number;
};

export type ToastItem = Required<Pick<ToastOptions, "tone">> & {
  id: number;
  title?: string;
  description?: string;
  duration: number;
};

export type ToastListener = (toast: ToastItem) => void;

const listeners = new Set<ToastListener>();
let nextId = 1;

function emit(options: ToastOptions): number {
  const item: ToastItem = { id: nextId++, tone: options.tone ?? "info", title: options.title, description: options.description, duration: options.duration ?? 4500 };
  listeners.forEach((listener) => listener(item));
  return item.id;
}

export function subscribeToasts(listener: ToastListener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const toast = {
  show: (options: ToastOptions) => emit(options),
  success: (title: string, description?: string) => emit({ tone: "success", title, description }),
  error: (title: string, description?: string) => emit({ tone: "error", title, description }),
  warning: (title: string, description?: string) => emit({ tone: "warning", title, description }),
  info: (title: string, description?: string) => emit({ tone: "info", title, description }),
};
