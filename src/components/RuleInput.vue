<script setup lang="ts">
import { computed } from "vue";
import type { ParsedRule } from "../core/dax";

const props = withDefaults(
  defineProps<{
    modelValue: string;
    parsed: ParsedRule;
    error?: string;
    placeholder?: string;
    ariaLabel?: string;
    large?: boolean;
    inputId?: string;
  }>(),
  {
    placeholder: "Δ 步进 或 函数",
    ariaLabel: "变换规则",
    large: false,
  },
);

const emit = defineEmits<{
  (event: "update:modelValue", value: string): void;
}>();

const invalid = computed(() => Boolean(props.error) || props.parsed.kind === "invalid");

const badge = computed(() => {
  if (invalid.value) return "!";
  if (props.parsed.kind === "delta") return "Δ";
  if (props.parsed.kind === "function") return "ƒ";
  return "";
});

const badgeClass = computed(() => {
  if (invalid.value) return "rule-badge-invalid";
  if (props.parsed.kind === "delta") return "rule-badge-delta";
  if (props.parsed.kind === "function") return "rule-badge-fn";
  return "rule-badge-empty";
});

const tooltip = computed(() => {
  if (props.error) return props.error;
  if (props.parsed.kind === "invalid") return props.parsed.error ?? "规则无效";
  if (props.parsed.kind === "delta") {
    return `每级步进：值 = base + (${props.parsed.delta}) × (level − 7)，L7 等于基准`;
  }
  if (props.parsed.kind === "function") {
    return `函数直接求值：${props.parsed.expr}（每一级独立计算）`;
  }
  return "未设置规则：该字段在所有级别保持与基准一致";
});
</script>

<template>
  <div
    class="rule-input"
    :class="{ 'is-invalid': invalid, 'is-large': large, 'is-empty': parsed.kind === 'none' && !invalid }"
    :title="tooltip"
  >
    <span class="rule-badge" :class="badgeClass">{{ badge }}</span>
    <input
      :id="inputId"
      class="rule-field"
      type="text"
      :value="modelValue"
      :placeholder="placeholder"
      :aria-label="ariaLabel"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    />
    <span v-if="parsed.kind === 'delta' && !invalid" class="rule-suffix">/ 级</span>
    <span v-else-if="parsed.kind === 'function' && !invalid" class="rule-suffix">f()</span>
  </div>
</template>

<style scoped>
.rule-input {
  display: flex;
  align-items: center;
  gap: 0;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-input);
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease,
    background 0.15s ease;
  min-width: 0;
  overflow: hidden;
}

.rule-input:hover {
  border-color: var(--border-strong);
}

.rule-input:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
  background: var(--bg-input-focus);
}

.rule-input.is-invalid {
  border-color: var(--danger);
  background: var(--danger-soft);
}

.rule-input.is-invalid:focus-within {
  box-shadow: 0 0 0 3px var(--danger-soft);
}

.rule-input.is-empty .rule-badge {
  color: var(--text-faint);
}

.rule-input.is-large {
  height: 38px;
}

.rule-badge {
  flex: none;
  width: 26px;
  align-self: stretch;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 700;
  border-right: 1px solid var(--border);
  user-select: none;
}

.rule-badge-empty {
  background: transparent;
}

.rule-badge-delta {
  color: var(--delta);
  background: var(--delta-soft);
  border-right-color: rgba(245, 184, 92, 0.22);
}

.rule-badge-fn {
  color: var(--fn);
  background: var(--fn-soft);
  border-right-color: rgba(177, 140, 255, 0.24);
}

.rule-badge-invalid {
  color: var(--danger);
  background: var(--danger-soft);
  border-right-color: rgba(255, 107, 129, 0.25);
}

.rule-field {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 100%;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  padding: 0 8px;
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: -0.01em;
}

.rule-field::placeholder {
  color: var(--text-faint);
  font-family: var(--font-sans);
  font-size: 11.5px;
  letter-spacing: 0;
}

.rule-input.is-large .rule-field {
  font-size: 12.5px;
  padding: 0 10px;
}

.rule-suffix {
  flex: none;
  padding: 0 8px 0 0;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-faint);
  user-select: none;
}

.rule-badge-invalid + .rule-field + .rule-suffix {
  color: var(--danger);
}
</style>
