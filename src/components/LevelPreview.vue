<script setup lang="ts">
import { computed, ref } from "vue";
import type { EvaluationResult, FieldDef, TuningDraft, TuningInfo } from "../core/dax";
import { LEVELS, LEVEL_CENTER, countImportedValues } from "../core/dax";
import { fieldValueConversion, getFieldDisplayMeta, type FieldDisplayMeta } from "../core/units";
import { shortValue } from "../utils/dom";
import CheckBox from "./CheckBox.vue";
import Icon from "./Icon.vue";

const props = defineProps<{
  info: TuningInfo;
  draft: TuningDraft;
  evaluation: EvaluationResult;
  previewLevel: number;
}>();

const emit = defineEmits<{
  (event: "select-level", level: number): void;
}>();

const showAll = ref(false);

const displayMetaMap = computed<Record<string, FieldDisplayMeta | null>>(() => {
  const map: Record<string, FieldDisplayMeta | null> = {};
  for (const field of props.info.fields) map[field.key] = getFieldDisplayMeta(field);
  return map;
});

function hasRule(field: FieldDef): boolean {
  return props.evaluation.byField[field.key]?.parsedRule.kind !== "none";
}

function isMeaningful(field: FieldDef): boolean {
  const fe = props.evaluation.byField[field.key];
  if (!fe) return false;
  if (fe.parsedRule.kind !== "none" || fe.baseError) return true;
  return LEVELS.some((level) => fe.values[level] !== fe.baseValue);
}

const visibleFields = computed(() =>
  props.info.fields.filter((field) => showAll.value || isMeaningful(field)),
);

const hiddenCount = computed(() => props.info.fields.length - visibleFields.value.length);

function compactCell(raw: string): string {
  if (raw.length <= 11) return raw;
  if (raw.includes(",")) {
    const parts = raw.split(",");
    if (parts.length > 2) return `${parts.slice(0, 2).join(",")},…`;
  }
  return `${raw.slice(0, 9)}…`;
}

function fieldEval(field: FieldDef) {
  return props.evaluation.byField[field.key];
}

function cellValue(field: FieldDef, level: number): string {
  return fieldEval(field)?.values[level] ?? "—";
}

function cellError(field: FieldDef, level: number): string | undefined {
  return fieldEval(field)?.errors[level];
}

function cellWarning(field: FieldDef, level: number): string | undefined {
  const fe = fieldEval(field);
  if (!fe || fe.errors[level]) return undefined;
  return fe.warnings[level];
}

function isImported(field: FieldDef, level: number): boolean {
  return fieldEval(field)?.importedLevels.includes(level) ?? false;
}

function cellTitle(field: FieldDef, level: number): string {
  const error = cellError(field, level);
  if (error) return error;
  const warning = cellWarning(field, level);
  if (warning) return warning;
  const raw = cellValue(field, level);
  const conversion = fieldValueConversion(field, raw);
  const suffix = isImported(field, level) ? " · 导入值" : "";
  return `${conversion ? `${raw}（${conversion}）` : raw}${suffix}`;
}

function hasImported(field: FieldDef): boolean {
  return (fieldEval(field)?.importedLevels.length ?? 0) > 0;
}

const importedFieldCount = computed(
  () => props.info.fields.filter((field) => hasImported(field)).length,
);
const importedValueCount = computed(() => countImportedValues(props.evaluation));

const centerSummary = computed(() => {
  if (props.evaluation.centerOverriddenKeys.length > 0) {
    return {
      text: `被 ${props.evaluation.centerOverriddenKeys.length} 个函数覆盖`,
      cls: "fn-color",
    };
  }
  if (props.evaluation.centerImportedKeys.length > 0) {
    return {
      text: `${props.evaluation.centerImportedKeys.length} 字段不同（导入）`,
      cls: "imported-color",
    };
  }
  return { text: "与基准一致", cls: "ok" };
});

function baseTitle(field: FieldDef): string {
  const fe = fieldEval(field);
  if (!fe) return "";
  if (fe.baseError) return fe.baseError;
  if (fe.baseWarning) return fe.baseWarning;
  const conversion = fieldValueConversion(field, fe.baseValue);
  return conversion ? `${fe.baseValue}（${conversion}）` : fe.baseValue;
}

function isChanged(field: FieldDef, level: number): boolean {
  const fe = fieldEval(field);
  if (!fe || fe.errors[level]) return false;
  return fe.values[level] !== fe.baseValue;
}

function subLabel(field: FieldDef): string {
  return field.attr === "value" ? field.tag : `${field.tag} · ${field.attr}`;
}

function ruleBadge(field: FieldDef): string {
  const kind = fieldEval(field)?.parsedRule.kind;
  if (kind === "delta") return "Δ";
  if (kind === "function") return "ƒ";
  if (kind === "invalid") return "!";
  return "";
}
</script>

<template>
  <div class="level-preview">
    <div class="preview-top">
      <div class="preview-summary">
        <div class="summary-item">
          <span class="summary-label">基准调音</span>
          <code class="summary-value">{{ info.name }}</code>
        </div>
        <div class="summary-item">
          <span class="summary-label">已设规则</span>
          <strong class="summary-value" :class="{ warn: evaluation.invalidRuleCount > 0 }">
            {{ evaluation.activeRuleCount }}
            <span v-if="evaluation.invalidRuleCount > 0" class="invalid-note">
              · {{ evaluation.invalidRuleCount }} 个无效
            </span>
          </strong>
        </div>
        <div class="summary-item">
          <span class="summary-label">中心级 L{{ LEVEL_CENTER }}</span>
          <strong
            class="summary-value"
            :class="centerSummary.cls"
            :title="
              evaluation.centerOverriddenKeys.length > 0
                ? `被 ${evaluation.centerOverriddenKeys.length} 个函数规则覆盖，_7 将不再等于基准`
                : evaluation.centerImportedKeys.length > 0
                  ? `${evaluation.centerImportedKeys.length} 个字段的 L7 值与基准不同（来自导入文件）`
                  : '中心级 L7 与基准一致'
            "
          >
            {{ centerSummary.text }}
          </strong>
        </div>
        <div class="summary-item">
          <span class="summary-label">导入的级别值</span>
          <strong
            class="summary-value"
            :class="importedValueCount > 0 ? 'imported-color' : 'muted'"
            :title="
              importedValueCount > 0
                ? `${importedFieldCount} 个字段在 L1–L15 使用导入值（共 ${importedValueCount} 个级别值）`
                : '没有来自文件 _1–_15 的差异值'
            "
          >
            {{
              importedValueCount > 0
                ? `${importedFieldCount} 字段 · ${importedValueCount} 值`
                : "无"
            }}
          </strong>
        </div>
        <div class="summary-item">
          <span class="summary-label">系列输出</span>
          <strong
            class="summary-value"
            :class="draft.enabled ? 'ok' : 'muted'"
            :title="draft.enabled ? '保存时生成 1–15 级' : '未启用系列生成（保留文件中原系列）'"
          >
            {{ draft.enabled ? "生成 1–15 级" : "保留原系列" }}
          </strong>
        </div>
      </div>
      <label class="show-all">
        <CheckBox :checked="showAll" label="显示全部字段" @change="showAll = $event" />
        <span>显示全部字段</span>
        <em>{{ info.fields.length }}</em>
      </label>
    </div>

    <div v-if="visibleFields.length === 0" class="preview-empty">
      <span class="empty-art"><Icon name="layers" :size="24" /></span>
      <strong>还没有可预览的变换</strong>
      <p>
        当前没有设置任何变换规则，1–15 级都会与基准完全一致。先到“基准编辑”中为若干字段填写数字步进或函数规则，再回到这里对比每一级的结果。
      </p>
      <button type="button" class="ghost-button" @click="showAll = true">显示全部字段</button>
    </div>

    <div v-else class="matrix-card">
      <div class="matrix-scroll">
        <table class="matrix-table">
          <colgroup>
            <col class="col-param" />
            <col v-for="level in LEVELS" :key="level" />
          </colgroup>
          <thead>
            <tr>
              <th class="sticky-col param-head">
                <span>参数</span>
                <em>基准值 · L{{ LEVEL_CENTER }}</em>
              </th>
              <th
                v-for="level in LEVELS"
                :key="level"
                class="level-head"
                :class="{
                  center: level === LEVEL_CENTER,
                  active: previewLevel === level,
                }"
              >
                <button
                  type="button"
                  class="level-head-btn"
                  :title="`选择预览级别 L${level}`"
                  @click="emit('select-level', level)"
                >
                  <span class="level-head-num">L{{ level }}</span>
                  <span v-if="level === LEVEL_CENTER" class="level-head-note">中心</span>
                  <span v-else-if="previewLevel === level" class="level-head-note">当前</span>
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="field in visibleFields" :key="field.key" :class="{ 'has-rule': hasRule(field) }">
              <th class="sticky-col param-cell" scope="row">
                <div class="param-main">
                  <span class="param-name">{{ field.label }}</span>
                  <span
                    v-if="ruleBadge(field)"
                    class="rule-mark"
                    :class="{
                      delta: ruleBadge(field) === 'Δ',
                      fn: ruleBadge(field) === 'ƒ',
                      invalid: ruleBadge(field) === '!',
                    }"
                  >
                    {{ ruleBadge(field) }}
                  </span>
                </div>
                <div class="param-meta">
                  <code>{{ subLabel(field) }}</code>
                  <span
                    v-if="displayMetaMap[field.key]"
                    class="param-unit"
                    :title="displayMetaMap[field.key]?.hint ?? displayMetaMap[field.key]?.range"
                  >
                    {{ displayMetaMap[field.key]?.badge }}
                  </span>
                  <span
                    v-if="hasImported(field)"
                    class="imported-tag"
                    :title="`该字段在 ${fieldEval(field)?.importedLevels.length} 个级别使用从文件导入的数值`"
                  >
                    导入
                  </span>
                  <span class="base-chip" :title="baseTitle(field)">
                    {{ shortValue(fieldEval(field)?.baseValue, 18) }}
                  </span>
                </div>
              </th>
              <td
                v-for="level in LEVELS"
                :key="level"
                class="value-cell"
                :class="{
                  center: level === LEVEL_CENTER,
                  active: previewLevel === level,
                  changed: isChanged(field, level),
                  imported: isImported(field, level),
                  error: Boolean(cellError(field, level)),
                  warning: Boolean(cellWarning(field, level)),
                }"
                :title="cellTitle(field, level)"
              >
                <span v-if="cellError(field, level)" class="cell-err">错误</span>
                <span v-else class="cell-content">
                  <span v-if="cellWarning(field, level)" class="cell-warn-mark">!</span>
                  {{ compactCell(cellValue(field, level)) }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="matrix-footer">
        <span>
          绿色表示该级结果与基准不同；琥珀色 <strong>!</strong> 表示超出逆向文档限幅（仅提示，不阻止保存）；点击表头级别可切换全局预览级别。
          <template v-if="hiddenCount > 0">
            已隐藏 {{ hiddenCount }} 个与基准完全一致的字段。
          </template>
        </span>
        <span class="matrix-legend">
          <span class="lg-dot center"></span> 中心级 L{{ LEVEL_CENTER }}
          <span class="lg-dot active"></span> 当前预览级 L{{ previewLevel }}
          <span class="lg-dot warn"></span> 超出限幅提示
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.level-preview {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 24px;
}

.preview-top {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.preview-summary {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 7px;
}

.summary-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 9px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
  min-width: 0;
}

.summary-label {
  font-size: 9.5px;
  color: var(--text-faint);
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.summary-value {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text);
  font-family: var(--font-mono);
  line-height: 1.45;
  white-space: normal;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.summary-value.ok {
  color: var(--success);
}
.summary-value.warn,
.summary-value.muted {
  color: var(--text-muted);
}
.summary-value.fn-color {
  color: var(--fn);
}
.summary-value.imported-color {
  color: var(--success);
}

.invalid-note {
  color: var(--danger);
  font-family: var(--font-sans);
  font-weight: 500;
}

.show-all {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: fit-content;
  align-self: flex-start;
  padding: 8px 11px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
  font-size: 11.5px;
  color: var(--text-secondary);
  cursor: pointer;
  user-select: none;
}

.show-all em {
  font-style: normal;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-faint);
}

.preview-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 52px 24px;
  border-radius: var(--radius-lg);
  border: 1px dashed var(--border-strong);
  background: rgba(255, 255, 255, 0.014);
  text-align: center;
}

.empty-art {
  width: 48px;
  height: 48px;
  border-radius: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(177, 140, 255, 0.09);
  color: var(--fn);
  border: 1px solid rgba(177, 140, 255, 0.16);
  margin-bottom: 4px;
}

.preview-empty strong {
  font-size: 13.5px;
  color: var(--text);
}

.preview-empty p {
  max-width: 460px;
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-muted);
}

.matrix-card {
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  background: var(--bg-panel);
  overflow: hidden;
}

.matrix-scroll {
  overflow-x: auto;
  max-height: calc(100vh - 300px);
  overflow-y: auto;
}

.matrix-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  min-width: 804px;
}

.matrix-table th,
.matrix-table td {
  border-bottom: 1px solid rgba(255, 255, 255, 0.045);
}

.matrix-table thead th {
  position: sticky;
  top: 0;
  z-index: 5;
  background: #141925;
  border-bottom: 1px solid var(--border-strong);
  padding: 0;
  height: 46px;
}

.matrix-table thead th.sticky-col {
  z-index: 7;
}

.col-param {
  width: 196px;
}

.sticky-col {
  position: sticky;
  left: 0;
  text-align: left;
  background: var(--bg-panel);
  z-index: 3;
  box-shadow: 1px 0 0 var(--border);
}

.param-head {
  padding: 0 10px !important;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 1px;
  background: #141925 !important;
}

.param-head span {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
}

.param-head em {
  font-style: normal;
  font-size: 9.5px;
  color: var(--text-faint);
  font-family: var(--font-mono);
}

.level-head {
  width: auto;
  min-width: 0;
}

.level-head-btn {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  position: relative;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.level-head-btn:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.level-head-num {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
}

.level-head-note {
  font-size: 8.5px;
  letter-spacing: 0.04em;
  color: var(--text-faint);
}

.level-head.center {
  background: rgba(245, 184, 92, 0.045);
}

.level-head.center .level-head-btn {
  color: var(--delta);
}

.level-head.center .level-head-note {
  color: var(--delta);
}

.level-head.active {
  background: rgba(90, 209, 230, 0.1);
}

.level-head.active::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: var(--accent);
}

.level-head.active .level-head-btn {
  color: var(--accent);
}

.level-head.active .level-head-note {
  color: var(--accent);
}

.level-head.center.active::after {
  background: var(--delta);
}

.level-head.center.active {
  background: rgba(245, 184, 92, 0.12);
}

.level-head.center.active .level-head-btn,
.level-head.center.active .level-head-note {
  color: var(--delta);
}

.matrix-table tbody th,
.matrix-table tbody td {
  height: 46px;
  padding: 5px 4px;
  vertical-align: middle;
}

.param-cell {
  padding: 6px 10px !important;
  background: var(--bg-panel);
}

.matrix-table tbody tr:hover .param-cell,
.matrix-table tbody tr:hover td {
  background-color: rgba(255, 255, 255, 0.022);
}

.param-cell {
  background-color: var(--bg-panel) !important;
}

.matrix-table tbody tr:hover .param-cell {
  background-color: #171c29 !important;
}

.param-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.param-name {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rule-mark {
  flex: none;
  width: 17px;
  height: 17px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 9.5px;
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

.param-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
  min-width: 0;
}

.param-meta code {
  font-family: var(--font-mono);
  font-size: 9.5px;
  color: var(--text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  flex: 1;
}

.param-unit {
  flex: none;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(90, 209, 230, 0.08);
  border: 1px solid rgba(90, 209, 230, 0.14);
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 8.5px;
  line-height: 1.45;
  white-space: nowrap;
}

.imported-tag {
  flex: none;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(110, 231, 168, 0.1);
  border: 1px solid rgba(110, 231, 168, 0.24);
  color: var(--success);
  font-size: 8.5px;
  line-height: 1.45;
  white-space: nowrap;
}

.base-chip {
  flex: none;
  max-width: 64px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.045);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 9.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.value-cell {
  text-align: center;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.value-cell.center {
  background: rgba(245, 184, 92, 0.035);
  color: var(--delta);
  font-weight: 600;
}

.value-cell.active {
  background: rgba(90, 209, 230, 0.055);
  box-shadow: inset 1px 0 0 rgba(90, 209, 230, 0.14), inset -1px 0 0 rgba(90, 209, 230, 0.14);
}

.value-cell.center.active {
  background: rgba(245, 184, 92, 0.09);
  box-shadow: inset 1px 0 0 rgba(245, 184, 92, 0.26), inset -1px 0 0 rgba(245, 184, 92, 0.26);
  color: var(--delta);
}

.value-cell.changed {
  color: var(--success);
  font-weight: 600;
}

.value-cell.imported .cell-content {
  text-decoration: underline dotted rgba(110, 231, 168, 0.55);
  text-underline-offset: 3px;
}

.value-cell.warning,
.value-cell.center.warning,
.value-cell.active.warning {
  color: var(--delta);
  background: rgba(245, 184, 92, 0.08);
  box-shadow: inset 1px 0 0 rgba(245, 184, 92, 0.24), inset -1px 0 0 rgba(245, 184, 92, 0.24);
}

.cell-content {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  max-width: 100%;
  min-width: 0;
  vertical-align: middle;
}

.cell-warn-mark {
  flex: none;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--delta-soft);
  color: var(--delta);
  font-family: var(--font-mono);
  font-size: 8px;
  font-weight: 700;
  line-height: 1;
}

.value-cell.error,
.value-cell.center.error {
  color: var(--danger);
  font-family: var(--font-sans);
  font-size: 10.5px;
  font-weight: 500;
}

.cell-err {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--danger-soft);
}

.matrix-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 9px 12px;
  border-top: 1px solid var(--border);
  background: rgba(0, 0, 0, 0.12);
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--text-faint);
}

.matrix-legend {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.lg-dot {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  display: inline-block;
  margin-left: 6px;
}

.lg-dot.center {
  background: var(--delta);
}

.lg-dot.active {
  background: var(--accent);
}

.lg-dot.warn {
  background: var(--delta);
  border-radius: 50%;
}

.matrix-footer strong {
  color: var(--delta);
  font-family: var(--font-mono);
}

@media (max-width: 1220px) {
  .preview-summary {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
