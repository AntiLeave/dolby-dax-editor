<script setup lang="ts">
import { dismissToast, toasts, type ToastKind } from "../composables/toast";
import Icon from "./Icon.vue";

function iconFor(kind: ToastKind): string {
  if (kind === "success") return "check";
  if (kind === "error") return "alert";
  if (kind === "warning") return "alert";
  return "info";
}
</script>

<template>
  <div class="toast-host" aria-live="polite">
    <transition-group name="toast">
      <div v-for="toast in toasts" :key="toast.id" class="toast" :class="`toast-${toast.kind}`">
        <span class="toast-icon"><Icon :name="iconFor(toast.kind)" :size="16" /></span>
        <span class="toast-message">{{ toast.message }}</span>
        <button class="toast-close" type="button" aria-label="关闭提示" @click="dismissToast(toast.id)">
          <Icon name="x" :size="14" />
        </button>
      </div>
    </transition-group>
  </div>
</template>

<style scoped>
.toast-host {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: none;
}

.toast {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  max-width: 420px;
  padding: 11px 12px 11px 13px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-strong);
  background: rgba(22, 27, 39, 0.96);
  box-shadow: var(--shadow-lg);
  backdrop-filter: blur(12px);
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.5;
}

.toast-icon {
  flex: none;
  margin-top: 1px;
  color: var(--accent);
}

.toast-success {
  border-color: rgba(110, 231, 168, 0.32);
}
.toast-success .toast-icon {
  color: var(--success);
}
.toast-error {
  border-color: rgba(255, 107, 129, 0.4);
}
.toast-error .toast-icon {
  color: var(--danger);
}
.toast-warning {
  border-color: rgba(245, 184, 92, 0.36);
}
.toast-warning .toast-icon {
  color: var(--delta);
}

.toast-message {
  flex: 1;
  word-break: break-word;
}

.toast-close {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.toast-close:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.98);
}
</style>
