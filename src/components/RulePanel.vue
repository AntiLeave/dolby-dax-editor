<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  EvaluationResult,
  FieldDef,
  TuningDraft,
  TuningInfo,
  ValidationIssue,
} from "../core/dax";
import {
  BATCH_SCOPES,
  LEVEL_CENTER,
  LEVEL_END,
  LEVEL_START,
  RULE_EXAMPLES,
  countImportedValues,
  parseRuleInput,
  resolveBatchScope,
} from "../core/dax";
import { getFieldDisplayMeta } from "../core/units";
import { shortValue } from "../utils/dom";
import Icon from "./Icon.vue";
import RuleInput from "./RuleInput.vue";

const props = defineProps<{
  info: TuningInfo;
  draft: TuningDraft;
  evaluation: EvaluationResult;
  selectedKeys: string[];
  issues: { errors: ValidationIssue[]; warnings: ValidationIssue[] };
}>();

const emit = defineEmits<{
  (event: "apply-batch", keys: string[], ruleInput: string): void;
  (event: "clear-rules", keys: string[]): void;
  (event: "remove-rule", key: string): void;
  (event: "focus-field", key: string): void;
  (event: "clear-all-imported"): void;
}>();

const scopeId = ref("selected");
const batchRule = ref("");
const confirmClear = ref(false);
let clearTimer: number | undefined;

watch(
  () => props.info.name,
  () => {
    scopeId.value = "selected";
    batchRule.value = "";
    confirmClear.value = false;
  },
);

const parsedBatch = computed(() => parseRuleInput(batchRule.value));
const isClearMode = computed(() => parsedBatch.value.kind === "none");

const importedValueCount = computed(() => countImportedValues(props.evaluation));
const importedFieldCount = computed(
  () =>
    Object.values(props.evaluation.byField).filter(
      (fieldEval) => fieldEval.importedLevels.length > 0,
    ).length,
);

const scopeOptions = computed(() => {
  const selected = new Set(props.selectedKeys);
  const selectedCount = props.info.fields.filter((field) => selected.has(field.key)).length;
  return [
    {
      id: "selected",
      label: "已选字段",
      description: "在字段列表中通过复选框勾选的字段",
      count: selectedCount,
    },
    ...BATCH_SCOPES.map((scope) => ({
      ...scope,
      count: resolveBatchScope(scope.id, props.info.fields, props.selectedKeys).length,
    })),
  ];
});

const currentScope = computed(
  () => scopeOptions.value.find((option) => option.id === scopeId.value) ?? scopeOptions.value[0],
);

const targets = computed(() =>
  resolveBatchScope(scopeId.value, props.info.fields, props.selectedKeys),
);

const batchIncompatible = computed(() => {
  if (parsedBatch.value.kind !== "delta") return 0;
  return targets.value.filter((field) => field.kind !== "number" && field.kind !== "vector").length;
});

const batchError = computed(() => {
  if (parsedBatch.value.kind === "invalid") {
    return parsedBatch.value.error ?? "规则语法错误";
  }
  if (batchIncompatible.value > 0) {
    return `所选范围包含 ${batchIncompatible.value} 个布尔/文本字段，数字步进不适用。请改用函数表达式，或缩小作用范围。`;
  }
  return undefined;
});

const canApply = computed(
  () =>
    targets.value.length > 0 &&
    parsedBatch.value.kind !== "invalid" &&
    batchIncompatible.value === 0,
);

const applyLabel = computed(() => {
  if (targets.value.length === 0) return "请先选择目标字段";
  if (isClearMode.value) return `清除 ${targets.value.length} 个字段的规则`;
  if (parsedBatch.value.kind === "invalid" || batchIncompatible.value > 0) return "请先修正规则";
  return `应用规则到 ${targets.value.length} 个字段`;
});

const quickExampleLabels = ["线性步进", "分段曲线", "箭头函数", "等响曲线（按频段）"];
const quickExamples = computed(() =>
  RULE_EXAMPLES.filter((example) => quickExampleLabels.includes(example.label)),
);

function applyBatch(): void {
  if (!canApply.value) return;
  const keys = targets.value.map((field) => field.key);
  if (isClearMode.value) {
    emit("clear-rules", keys);
  } else {
    emit("apply-batch", keys, batchRule.value.trim());
  }
}

function useExample(rule: string): void {
  batchRule.value = rule;
}

interface ActiveRuleItem {
  field: FieldDef;
  raw: string;
  parsed: EvaluationResult["byField"][string]["parsedRule"];
  error?: string;
  fieldEval: EvaluationResult["byField"][string];
}

const activeRules = computed<ActiveRuleItem[]>(() => {
  const items: ActiveRuleItem[] = [];
  for (const field of props.info.fields) {
    const fieldEval = props.evaluation.byField[field.key];
    if (!fieldEval) continue;
    if (fieldEval.parsedRule.kind === "none") continue;
    items.push({
      field,
      raw: fieldEval.parsedRule.raw.trim(),
      parsed: fieldEval.parsedRule,
      error: fieldEval.ruleError,
      fieldEval,
    });
  }
  return items;
});

const sampleLevels = [LEVEL_START, LEVEL_CENTER, LEVEL_END];

function badgeFor(item: ActiveRuleItem): string {
  if (item.error || item.parsed.kind === "invalid") return "!";
  if (item.parsed.kind === "delta") return "Δ";
  return "ƒ";
}

function badgeClass(item: ActiveRuleItem): string {
  const badge = badgeFor(item);
  if (badge === "!") return "invalid";
  if (badge === "Δ") return "delta";
  return "fn";
}

function fieldTag(field: FieldDef): string {
  if (field.identifier) return `${field.tag} · ${field.attr}`;
  if (field.tag === "element") return `mix_matrix.element[${field.occurrence}]`;
  return field.attr === "value" ? field.tag : `${field.tag}.${field.attr}`;
}

function fieldUnitBadge(field: FieldDef): string {
  return getFieldDisplayMeta(field)?.badge ?? "";
}

function sequenceValue(item: ActiveRuleItem, level: number): string {
  return shortValue(item.fieldEval.values[level], 14);
}

function onClearAll(): void {
  if (!confirmClear.value) {
    confirmClear.value = true;
    if (clearTimer) window.clearTimeout(clearTimer);
    clearTimer = window.setTimeout(() => {
      confirmClear.value = false;
    }, 3500);
    return;
  }
  confirmClear.value = false;
  if (clearTimer) window.clearTimeout(clearTimer);
  emit(
    "clear-rules",
    activeRules.value.map((item) => item.field.key),
  );
}

function issueText(issue: ValidationIssue): string {
  return issue.fieldLabel ? `${issue.fieldLabel} · ${issue.message}` : issue.message;
}
</script>

<template>
  <aside class="rule-panel">
    <header class="panel-header">
      <span class="panel-icon"><Icon name="wand" :size="17" /></span>
      <div class="panel-title">
        <h2>变换规律</h2>
        <span>Transformation Rules</span>
      </div>
      <span class="rule-count" :class="{ active: activeRules.length > 0 }">
        {{ activeRules.length }} 条
      </span>
    </header>

    <div class="panel-scroll">
      <!-- Formula cheat sheet -->
      <div class="formula-card">
        <div class="formula-row">
          <span class="mode-chip delta">Δ 数字</span>
          <code>base + Δ × (level − 7)</code>
        </div>
        <p class="formula-note">
          每级步进量；L7 等于基准，L1 偏移 <code>−6</code>，L15 偏移 <code>+8</code>。
        </p>
        <div class="formula-divider"></div>
        <div class="formula-row">
          <span class="mode-chip fn">ƒ 函数</span>
          <code>f(base, level, offset)</code>
        </div>
        <p class="formula-note">
          每一级直接求值（包括 L7）；仅函数规则可能让 <code>_7</code> 不同于基准。
        </p>
      </div>

      <!-- Imported per-level data -->
      <section v-if="importedValueCount > 0" class="import-card">
        <div class="import-card-head">
          <span class="import-card-icon"><Icon name="layers" :size="13" /></span>
          <strong>已导入 1–15 级数据</strong>
          <button
            type="button"
            class="text-button danger"
            title="清除所有来自文件的 1–15 级字段值，未设规则的字段将跟随基准"
            @click="emit('clear-all-imported')"
          >
            清除全部
          </button>
        </div>
        <p>
          文件中的 <code>_1</code>–<code>_15</code> 已有数值已载入：
          <strong>{{ importedFieldCount }}</strong> 个字段 / <strong>{{ importedValueCount }}</strong> 个级别值。
          未设规则的字段会保留导入值，设置规则后由规则覆盖。
        </p>
      </section>

      <!-- Live issues -->
      <div v-if="issues.errors.length || issues.warnings.length" class="issue-stack">
        <button
          v-for="issue in issues.errors.slice(0, 3)"
          :key="`e-${issue.kind}-${issue.fieldKey ?? issue.message}`"
          type="button"
          class="issue-row error"
          :class="{ clickable: Boolean(issue.fieldKey) }"
          :disabled="!issue.fieldKey"
          :title="issueText(issue)"
          @click="issue.fieldKey && emit('focus-field', issue.fieldKey)"
        >
          <Icon name="alert" :size="13" />
          <span>{{ issueText(issue) }}</span>
        </button>
        <div v-if="issues.errors.length > 3" class="issue-more">
          还有 {{ issues.errors.length - 3 }} 个错误，请查看字段红色提示。
        </div>
        <button
          v-for="issue in issues.warnings.slice(0, 4)"
          :key="`w-${issue.kind}-${issue.message}`"
          type="button"
          class="issue-row warning"
          :class="{ clickable: Boolean(issue.fieldKey) }"
          :disabled="!issue.fieldKey"
          :title="issueText(issue)"
          @click="issue.fieldKey && emit('focus-field', issue.fieldKey)"
        >
          <Icon name="info" :size="13" />
          <span>{{ issueText(issue) }}</span>
        </button>
        <div v-if="issues.warnings.length > 4" class="issue-more">
          还有 {{ issues.warnings.length - 4 }} 条提示，请查看对应字段的琥珀色标记。
        </div>
      </div>

      <!-- Batch rule builder -->
      <section class="panel-card">
        <div class="card-head">
          <h3>批量应用规则</h3>
          <span class="card-hint">覆盖目标字段现有规则</span>
        </div>

        <label class="control-label" for="batch-scope">作用范围</label>
        <div class="select-wrap">
          <select id="batch-scope" v-model="scopeId" class="select-input">
            <option v-for="option in scopeOptions" :key="option.id" :value="option.id">
              {{ option.label }}（{{ option.count }}）
            </option>
          </select>
          <span class="select-chevron"><Icon name="chevron-down" :size="14" /></span>
        </div>
        <p class="scope-desc">
          {{ currentScope?.description }} · 将作用于
          <strong>{{ targets.length }}</strong> 个字段
        </p>

        <label class="control-label" for="batch-rule">规则表达式</label>
        <RuleInput
          v-model="batchRule"
          input-id="batch-rule"
          :parsed="parsedBatch"
          :error="batchError"
          placeholder="例如 -5 或 base - (level - 7) * 5"
          aria-label="批量规则表达式"
          large
        />
        <p v-if="batchError" class="inline-error">{{ batchError }}</p>

        <div class="quick-examples">
          <span class="quick-label">填入示例</span>
          <button
            v-for="example in quickExamples"
            :key="example.label"
            type="button"
            class="example-chip"
            :title="example.rule"
            @click="useExample(example.rule)"
          >
            {{ example.label }}
          </button>
        </div>

        <button
          type="button"
          class="primary-button full"
          :class="{ danger: isClearMode && targets.length > 0, disabled: !canApply }"
          :disabled="!canApply"
          @click="applyBatch"
        >
          <Icon :name="isClearMode ? 'trash' : 'wand'" :size="15" />
          {{ applyLabel }}
        </button>
        <p v-if="targets.length === 0" class="scope-empty">
          “已选字段”为空：在中间字段列表中勾选目标字段，或在上方切换作用范围。
        </p>
      </section>

      <!-- Active rules -->
      <section class="panel-card">
        <div class="card-head">
          <h3>
            已设规则
            <span class="count-pill">{{ activeRules.length }}</span>
          </h3>
          <button
            v-if="activeRules.length > 0"
            type="button"
            class="text-button danger"
            :class="{ confirming: confirmClear }"
            @click="onClearAll"
          >
            {{ confirmClear ? "再次点击确认清空" : "清空全部" }}
          </button>
        </div>
        <p class="rules-save-hint">
          <Icon name="save" :size="11" />
          规则、设备 ID 模板与系列生成开关会随文件一起保存，下次打开自动恢复
        </p>

        <div v-if="activeRules.length === 0" class="rules-empty">
          <span class="empty-glyph">ƒ</span>
          <p>还没有变换规则。为字段填写数字（每级步进）或函数表达式（每级直接求值），即可在 1–15 级预览结果。</p>
        </div>

        <div v-else class="rules-list">
          <div
            v-for="item in activeRules"
            :key="item.field.key"
            class="rule-item"
            :class="{ invalid: Boolean(item.error) }"
          >
            <div class="rule-item-top">
              <span class="rule-mark" :class="badgeClass(item)">{{ badgeFor(item) }}</span>
              <button
                type="button"
                class="rule-main"
                title="定位到该字段"
                @click="emit('focus-field', item.field.key)"
              >
                <span class="rule-field-label">{{ item.field.label }}</span>
                <code class="rule-field-tag">{{ fieldTag(item.field) }}</code>
              </button>
              <span v-if="fieldUnitBadge(item.field)" class="rule-unit">
                {{ fieldUnitBadge(item.field) }}
              </span>
              <button
                type="button"
                class="icon-button danger"
                title="移除此规则"
                aria-label="移除此规则"
                @click="emit('remove-rule', item.field.key)"
              >
                <Icon name="x" :size="14" />
              </button>
            </div>
            <code class="rule-expr" :title="item.raw">{{ item.raw }}</code>
            <div v-if="item.error" class="rule-error-line" :title="item.error">
              <Icon name="alert" :size="11" />
              <span>{{ item.error }}</span>
            </div>
            <div v-else class="rule-sequence">
              <template v-for="(level, index) in sampleLevels" :key="level">
                <span v-if="index > 0" class="seq-arrow">›</span>
                <span class="seq-item" :class="{ center: level === LEVEL_CENTER }">
                  <em>L{{ level }}</em>
                  <span :title="item.fieldEval.values[level]">{{ sequenceValue(item, level) }}</span>
                </span>
              </template>
            </div>
          </div>
        </div>
      </section>

      <!-- Syntax help -->
      <details class="help-box">
        <summary class="help-summary">
          <span class="help-summary-left">
            <Icon name="info" :size="14" />
            语法与完整示例
          </span>
          <span class="help-chevron"><Icon name="chevron-down" :size="14" /></span>
        </summary>
        <div class="help-body">
          <div class="syntax-grid">
            <code>base</code>
            <span>字段基准值：数字、布尔或数组（数组字段为 <code>number[]</code>）</span>
            <code>level</code>
            <span>当前级别，{{ LEVEL_START }}–{{ LEVEL_END }}（中心 L{{ LEVEL_CENTER }}）</span>
            <code>offset</code>
            <span>相对中心级的偏移：<code>level - {{ LEVEL_CENTER }}</code></span>
            <code>frequency</code>
            <span>当前频段频率（Hz），仅 <code>band_optimizer</code> / <code>band_regulator</code> 频段字段可用；其余字段为 0</span>
            <code>bandIndex</code>
            <span>当前频段下标（0 起），非频段字段为 -1</span>
            <code>clamp(x, a, b)</code>
            <span>把数值限制在 [a, b] 范围内</span>
            <code>round(x, d)</code>
            <span>四舍五入到 d 位小数</span>
            <code>lerp(a, b, t)</code>
            <span>在 a 与 b 之间按 t 线性插值</span>
            <code>interp(x, pts, logX?)</code>
            <span>
              按 <code>[[x, y], ...]</code> 点表分段线性插值（两端夹紧）；<code>logX = true</code>
              时按对数 x 插值，适合频率 / 等响曲线
            </span>
          </div>
          <p class="help-note">
            也可以写箭头函数，如 <code>(base, level, offset, frequency) =&gt; ...</code> 或
            <code>level =&gt; ...</code>，支持语句块写法；
            数组字段必须返回等长数组（返回单个数值时会广播到所有项）。布尔字段请返回
            <code>true</code> / <code>false</code>。
          </p>
          <div class="help-examples">
            <button
              v-for="example in RULE_EXAMPLES"
              :key="example.label"
              type="button"
              class="example-row"
              title="点击填入批量规则输入框"
              @click="useExample(example.rule)"
            >
              <span class="example-row-head">
                <span class="example-label">{{ example.label }}</span>
                <span class="example-hint">{{ example.hint }}</span>
              </span>
              <code>{{ example.rule }}</code>
            </button>
          </div>
        </div>
      </details>
    </div>
  </aside>
</template>

<style scoped>
.rule-panel {
  width: 338px;
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--bg-sidebar);
  border-left: 1px solid var(--border);
}

.panel-header {
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
  height: 52px;
  padding: 0 14px;
  border-bottom: 1px solid var(--border);
}

.panel-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--fn);
  background: rgba(177, 140, 255, 0.1);
  border: 1px solid rgba(177, 140, 255, 0.2);
}

.panel-title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}

.panel-title h2 {
  margin: 0;
  font-size: 13px;
  font-weight: 650;
  color: var(--text);
  line-height: 1.3;
}

.panel-title span {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  color: var(--text-faint);
}

.rule-count {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-raised);
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
}

.rule-count.active {
  color: var(--fn);
  border-color: rgba(177, 140, 255, 0.28);
  background: rgba(177, 140, 255, 0.08);
}

.panel-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 12px 22px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* Formula card */
.formula-card {
  padding: 11px 12px;
  border-radius: 11px;
  border: 1px solid var(--border);
  background: var(--panel-bg);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.formula-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.formula-row code {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mode-chip {
  flex: none;
  padding: 2px 6px;
  border-radius: 5px;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.mode-chip.delta {
  color: var(--delta);
  background: var(--delta-soft);
}

.mode-chip.fn {
  color: var(--fn);
  background: var(--fn-soft);
}

.formula-note {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.55;
  color: var(--text-muted);
}

.formula-note code {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-secondary);
}

.formula-divider {
  height: 1px;
  background: var(--border);
  margin: 3px 0;
}

/* Imported per-level data */
.import-card {
  padding: 9px 10px;
  border-radius: 10px;
  border: 1px solid rgba(110, 231, 168, 0.24);
  background: rgba(110, 231, 168, 0.06);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.import-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.import-card-icon {
  flex: none;
  display: inline-flex;
  color: var(--success);
}

.import-card-head strong {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  font-weight: 650;
  color: var(--success);
}

.import-card p {
  margin: 0;
  font-size: 10px;
  line-height: 1.55;
  color: var(--text-muted);
}

.import-card p strong {
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-weight: 600;
}

.import-card p code {
  font-family: var(--font-mono);
  font-size: 9.5px;
  color: var(--text-secondary);
}

/* Issues */
.issue-stack {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.issue-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  width: 100%;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 10.5px;
  line-height: 1.5;
  text-align: left;
  background: transparent;
  cursor: default;
}

.issue-row span {
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.issue-row svg {
  flex: none;
  margin-top: 1px;
}

.issue-row.error {
  color: #ff9aa9;
  background: rgba(255, 107, 129, 0.08);
  border-color: rgba(255, 107, 129, 0.2);
}

.issue-row.warning {
  color: #f3cd90;
  background: rgba(245, 184, 92, 0.07);
  border-color: rgba(245, 184, 92, 0.18);
}

.issue-row.clickable {
  cursor: pointer;
}
.issue-row.clickable:hover {
  filter: brightness(1.12);
}

.issue-more {
  padding: 0 4px;
  font-size: 10px;
  color: var(--text-faint);
}

/* Panel cards */
.panel-card {
  padding: 12px;
  border-radius: 11px;
  border: 1px solid var(--border);
  background: var(--panel-bg);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.card-head h3 {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 650;
  color: var(--text);
}

.card-hint {
  font-size: 9.5px;
  color: var(--text-faint);
  white-space: nowrap;
}

.count-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 17px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--bg-raised);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 9.5px;
}

.control-label {
  margin-top: 3px;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--text-muted);
  letter-spacing: 0.02em;
}

.select-wrap {
  position: relative;
}

.select-input {
  width: 100%;
  height: 34px;
  padding: 0 30px 0 10px;
  appearance: none;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text);
  font-size: 12px;
  outline: none;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.select-input:hover {
  border-color: var(--border-strong);
}

.select-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.select-chevron {
  position: absolute;
  right: 9px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-faint);
  pointer-events: none;
  display: inline-flex;
}

.scope-desc {
  margin: -1px 0 2px;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--text-faint);
}

.scope-desc strong {
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-weight: 600;
}

.inline-error {
  margin: -2px 0 0;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--danger);
}

.quick-examples {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 1px;
}

.quick-label {
  font-size: 10px;
  color: var(--text-faint);
  margin-right: 1px;
}

.example-chip {
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-muted);
  font-size: 10px;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    color 0.14s ease,
    background 0.14s ease;
}

.example-chip:hover {
  border-color: rgba(177, 140, 255, 0.4);
  color: var(--fn);
  background: rgba(177, 140, 255, 0.08);
}

.scope-empty {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--text-faint);
}

/* Active rules */
.text-button {
  border: 0;
  background: transparent;
  padding: 2px 4px;
  border-radius: 5px;
  font-size: 10.5px;
  cursor: pointer;
  color: var(--text-muted);
}

.text-button.danger:hover {
  color: var(--danger);
  background: var(--danger-soft);
}

.text-button.confirming {
  color: var(--danger);
  background: var(--danger-soft);
  font-weight: 600;
}

.rules-save-hint {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 0;
  font-size: 9.5px;
  line-height: 1.5;
  color: var(--text-faint);
}

.rules-save-hint svg {
  flex: none;
  margin-top: 2px;
  color: var(--accent);
  opacity: 0.8;
}

.rules-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 16px 10px 14px;
  text-align: center;
  border: 1px dashed var(--border);
  border-radius: 9px;
}

.empty-glyph {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  color: var(--fn);
  background: var(--fn-soft);
}

.rules-empty p {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.6;
  color: var(--text-muted);
}

.rules-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.rule-item {
  padding: 8px 9px 7px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.018);
  display: flex;
  flex-direction: column;
  gap: 5px;
  transition: border-color 0.15s ease;
}

.rule-item:hover {
  border-color: var(--border-strong);
}

.rule-item.invalid {
  border-color: rgba(255, 107, 129, 0.35);
  background: rgba(255, 107, 129, 0.05);
}

.rule-item-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.rule-mark {
  flex: none;
  width: 19px;
  height: 19px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
}

.rule-mark.delta {
  color: var(--delta);
  background: var(--delta-soft);
}

.rule-mark.fn {
  color: var(--fn);
  background: var(--fn-soft);
}

.rule-mark.invalid {
  color: var(--danger);
  background: var(--danger-soft);
}

.rule-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
  color: inherit;
}

.rule-main:hover .rule-field-label {
  color: var(--accent);
}

.rule-field-label {
  max-width: 100%;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.14s ease;
}

.rule-field-tag {
  max-width: 100%;
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rule-unit {
  flex: none;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(90, 209, 230, 0.08);
  border: 1px solid rgba(90, 209, 230, 0.14);
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 8.5px;
  line-height: 1.5;
  white-space: nowrap;
}

.icon-button {
  flex: none;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  cursor: pointer;
  transition:
    background 0.14s ease,
    color 0.14s ease;
}

.icon-button:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.icon-button.danger:hover {
  color: var(--danger);
  background: var(--danger-soft);
}

.rule-expr {
  display: block;
  padding: 4px 7px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.22);
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.5;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rule-error-line {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  font-size: 10px;
  line-height: 1.45;
  color: var(--danger);
}

.rule-error-line svg {
  flex: none;
  margin-top: 1px;
}

.rule-error-line span {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.rule-sequence {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px 4px;
  font-family: var(--font-mono);
  font-size: 9.5px;
  color: var(--text-muted);
}

.seq-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.seq-item em {
  font-style: normal;
  color: var(--text-faint);
  font-size: 9px;
}

.seq-item.center span {
  color: var(--delta);
}

.seq-arrow {
  color: var(--text-faint);
  opacity: 0.6;
}

/* Help */
.help-box {
  border-radius: 11px;
  border: 1px solid var(--border);
  background: var(--panel-bg);
  overflow: hidden;
}

.help-summary {
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  cursor: pointer;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-secondary);
  user-select: none;
}

.help-summary::-webkit-details-marker {
  display: none;
}

.help-summary:hover {
  color: var(--text);
}

.help-summary-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.help-chevron {
  display: inline-flex;
  color: var(--text-faint);
  transition: transform 0.18s ease;
}

.help-box[open] .help-chevron {
  transform: rotate(180deg);
}

.help-body {
  padding: 2px 12px 12px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.syntax-grid {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 5px 9px;
  padding-top: 8px;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--text-muted);
}

.syntax-grid code {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--fn);
}

.syntax-grid span code,
.help-note code {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-secondary);
  background: rgba(255, 255, 255, 0.05);
  padding: 0 3px;
  border-radius: 3px;
}

.help-note {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.65;
  color: var(--text-muted);
}

.help-examples {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.example-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 3px;
  padding: 7px 8px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.018);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    background 0.14s ease;
}

.example-row:hover {
  border-color: rgba(177, 140, 255, 0.4);
  background: rgba(177, 140, 255, 0.06);
}

.example-row-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.example-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text);
  white-space: nowrap;
}

.example-hint {
  font-size: 9px;
  color: var(--text-faint);
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.example-row code {
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1.45;
  color: var(--text-secondary);
  word-break: break-all;
}

@media (max-width: 1260px) {
  .rule-panel {
    width: 312px;
  }
}
</style>
