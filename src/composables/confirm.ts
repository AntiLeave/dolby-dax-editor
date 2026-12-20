import { shallowRef } from "vue";

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  tone?: "primary" | "danger";
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (confirmed: boolean) => void;
}

export const pendingConfirm = shallowRef<PendingConfirm | null>(null);

export function askConfirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    pendingConfirm.value = { ...options, resolve };
  });
}

export function answerConfirm(confirmed: boolean): void {
  const current = pendingConfirm.value;
  if (!current) return;
  pendingConfirm.value = null;
  current.resolve(confirmed);
}
