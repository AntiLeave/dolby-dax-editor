<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { answerConfirm, pendingConfirm } from "../composables/confirm";
import Icon from "./Icon.vue";

const confirmButton = ref<HTMLButtonElement | null>(null);

watch(pendingConfirm, async (value) => {
  if (!value) return;
  await nextTick();
  confirmButton.value?.focus();
});

function onKeydown(event: KeyboardEvent): void {
  if (!pendingConfirm.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    answerConfirm(false);
  } else if (event.key === "Enter") {
    event.preventDefault();
    event.stopPropagation();
    answerConfirm(true);
  }
}

onMounted(() => window.addEventListener("keydown", onKeydown, true));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown, true));
</script>

<template>
  <Teleport to="body">
    <Transition name="confirm">
      <div v-if="pendingConfirm" class="confirm-backdrop" @mousedown.self="answerConfirm(false)">
        <div
          class="confirm-card"
          role="alertdialog"
          aria-modal="true"
          :aria-label="pendingConfirm.title"
        >
          <span class="confirm-icon" :class="pendingConfirm.tone === 'danger' ? 'danger' : 'info'">
            <Icon :name="pendingConfirm.tone === 'danger' ? 'alert' : 'info'" :size="19" />
          </span>
          <div class="confirm-content">
            <h3>{{ pendingConfirm.title }}</h3>
            <p>{{ pendingConfirm.message }}</p>
          </div>
          <div class="confirm-actions">
            <button type="button" class="ghost-button" @click="answerConfirm(false)">
              {{ pendingConfirm.cancelText ?? "取消" }}
            </button>
            <button
              ref="confirmButton"
              type="button"
              class="primary-button"
              :class="{ danger: pendingConfirm.tone === 'danger' }"
              @click="answerConfirm(true)"
            >
              {{ pendingConfirm.confirmText ?? "确定" }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 950;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(5, 8, 13, 0.72);
  backdrop-filter: blur(6px);
}

.confirm-card {
  width: min(430px, 100%);
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 12px 13px;
  padding: 18px 18px 15px;
  border-radius: 16px;
  border: 1px solid var(--border-strong);
  background: linear-gradient(170deg, #171d2b, #10141e);
  box-shadow: 0 28px 70px rgba(0, 0, 0, 0.55);
}

.confirm-icon {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.confirm-icon.danger {
  color: var(--delta);
  background: var(--delta-soft);
  border: 1px solid rgba(245, 184, 92, 0.22);
}

.confirm-icon.info {
  color: var(--accent);
  background: rgba(90, 209, 230, 0.1);
  border: 1px solid rgba(90, 209, 230, 0.2);
}

.confirm-content {
  min-width: 0;
  padding-top: 1px;
}

.confirm-content h3 {
  margin: 0 0 5px;
  font-size: 14.5px;
  font-weight: 650;
  color: var(--text);
  line-height: 1.35;
}

.confirm-content p {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-muted);
  word-break: break-word;
}

.confirm-actions {
  grid-column: 1 / -1;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 5px;
}

.confirm-enter-active,
.confirm-leave-active {
  transition: opacity 0.16s ease;
}

.confirm-enter-active .confirm-card,
.confirm-leave-active .confirm-card {
  transition:
    transform 0.16s ease,
    opacity 0.16s ease;
}

.confirm-enter-from,
.confirm-leave-to {
  opacity: 0;
}

.confirm-enter-from .confirm-card,
.confirm-leave-to .confirm-card {
  opacity: 0;
  transform: translateY(8px) scale(0.98);
}
</style>
