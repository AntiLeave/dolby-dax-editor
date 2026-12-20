import { ref } from "vue";

export type ToastKind = "success" | "error" | "info" | "warning";

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

export const toasts = ref<ToastItem[]>([]);

let nextId = 1;

export function showToast(message: string, kind: ToastKind = "info", duration = 3400): void {
  const id = nextId++;
  toasts.value.push({ id, kind, message });
  if (duration > 0) {
    window.setTimeout(() => dismissToast(id), duration);
  }
}

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((toast) => toast.id !== id);
}
