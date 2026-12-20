<script setup lang="ts">
import Icon from "./Icon.vue";

const props = withDefaults(
  defineProps<{
    checked: boolean;
    indeterminate?: boolean;
    disabled?: boolean;
    label?: string;
  }>(),
  { indeterminate: false, disabled: false, label: "选择" },
);

const emit = defineEmits<{
  (event: "change", checked: boolean): void;
}>();

function onClick(event: MouseEvent): void {
  event.stopPropagation();
  if (props.disabled) return;
  emit("change", !props.checked);
}
</script>

<template>
  <button
    type="button"
    class="checkbox"
    :class="{ checked, indeterminate, disabled }"
    role="checkbox"
    :aria-checked="indeterminate ? 'mixed' : checked"
    :aria-label="label"
    :disabled="disabled"
    @click="onClick"
  >
    <Icon v-if="indeterminate" name="minus" :size="11" :stroke-width="2.6" />
    <Icon v-else-if="checked" name="check" :size="11" :stroke-width="2.8" />
  </button>
</template>

<style scoped>
.checkbox {
  width: 16px;
  height: 16px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 5px;
  border: 1.5px solid var(--border-strong);
  background: transparent;
  color: #071018;
  cursor: pointer;
  transition:
    background 0.12s ease,
    border-color 0.12s ease,
    box-shadow 0.12s ease;
}

.checkbox:hover:not(.disabled) {
  border-color: var(--accent);
}

.checkbox.checked,
.checkbox.indeterminate {
  background: var(--accent);
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(90, 209, 230, 0.12);
}

.checkbox.disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>
