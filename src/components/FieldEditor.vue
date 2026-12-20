<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import type {
  BandRow,
  EvaluationResult,
  FieldDef,
  GroupDef,
  TuningDraft,
  TuningInfo,
} from "../core/dax";
import { LEVELS, LEVEL_CENTER } from "../core/dax";
import { attrLabel } from "../core/labels";
import {
  fieldValueConversion,
  getFieldDisplayMeta,
  getVectorDetails,
  type FieldDisplayMeta,
  type VectorDetail,
} from "../core/units";
import { fieldDomId, shortValue } from "../utils/dom";
import CheckBox from "./CheckBox.vue";
import Icon from "./Icon.vue";
import RuleInput from "./RuleInput.vue";

interface DisplayGroup {
  group: GroupDef;
  fields: FieldDef[];
  bandRows: BandRow[];
}

const props = defineProps<{
  info: TuningInfo;
  draft: TuningDraft;
  evaluation: EvaluationResult;
  previewLevel: number;
  selectedKeys: string[];
  focusedKey: string | null;
}>();

const emit = defineEmits<{
  (event: "update-base", key: string, value: string): void;
  (event: "update-rule", key: string, value: string): void;
  (event: "set-selection", keys: string[], selected: boolean): void;
  (event: "clear-imported", keys: string[]): void;
}>();

const searchText = ref("");
const onlyRules = ref(false);

const query = computed(() => searchText.value.trim().toLowerCase());

function matchesField(field: FieldDef): boolean {
  const fieldEval = props.evaluation.byField[field.key];
  if (onlyRules.value) {
    if (!fieldEval || fieldEval.parsedRule.kind === "none") return false;
  }
  if (!query.value) return true;
  const haystack = [
    field.label,
    field.tag,
    field.tagLabel,
    field.attr,
    field.attrLabel,
    field.identifier ?? "",
    props.draft.ruleInputs[field.key] ?? "",
    fieldEval?.parsedRule.text ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return query.value.split(/\s+/).every((token) => haystack.includes(token));
}

const filteredGroups = computed<DisplayGroup[]>(() => {
  const out: DisplayGroup[] = [];
  for (const group of props.info.groups) {
    if (group.kind === "bands") {
      const keptRows: BandRow[] = [];
      const keptKeys = new Set<string>();
      for (const row of group.bandRows) {
        const cells = Object.values(row.fields);
        if (cells.some((field) => matchesField(field))) {
          keptRows.push(row);
          for (const cell of cells) keptKeys.add(cell.key);
        }
      }
      const fields = group.fields.filter((field) => keptKeys.has(field.key));
      if (fields.length > 0) out.push({ group, fields, bandRows: keptRows });
    } else {
      const fields = group.fields.filter((field) => matchesField(field));
      if (fields.length > 0) out.push({ group, fields, bandRows: [] });
    }
  }
  return out;
});

const visibleFieldCount = computed(() =>
  filteredGroups.value.reduce((total, item) => total + item.fields.length, 0),
);

const selectedSet = computed(() => new Set(props.selectedKeys));

const displayMetaMap = computed<Record<string, FieldDisplayMeta | null>>(() => {
  const map: Record<string, FieldDisplayMeta | null> = {};
  for (const group of props.info.groups) {
    for (const field of group.fields) map[field.key] = getFieldDisplayMeta(field);
  }
  return map;
});

const vectorDetailsMap = computed<Record<string, VectorDetail | null>>(() => {
  const map: Record<string, VectorDetail | null> = {};
  for (const group of props.info.groups) {
    for (const field of group.fields) {
      if (field.kind === "vector") map[field.key] = getVectorDetails(field);
    }
  }
  return map;
});

function columnMeta(group: GroupDef, attr: string): FieldDisplayMeta | null {
  const field = group.fields.find((item) => item.attr === attr);
  return field ? displayMetaMap.value[field.key] ?? null : null;
}

function allSelected(keys: string[]): boolean {
  return keys.length > 0 && keys.every((key) => selectedSet.value.has(key));
}

function someSelected(keys: string[]): boolean {
  let count = 0;
  for (const key of keys) if (selectedSet.value.has(key)) count++;
  return count > 0 && count < keys.length;
}

function toggleSelection(keys: string[], selected?: boolean): void {
  const target = selected ?? !allSelected(keys);
  emit("set-selection", keys, target);
}

function toggleRow(row: BandRow): void {
  toggleSelection(
    Object.values(row.fields).map((field) => field.key),
  );
}

function fieldEval(field: FieldDef) {
  return props.evaluation.byField[field.key];
}

function resultValue(field: FieldDef): string {
  return fieldEval(field)?.values[props.previewLevel] ?? "";
}

function resultError(field: FieldDef): string | undefined {
  return fieldEval(field)?.errors[props.previewLevel];
}

function isChanged(field: FieldDef): boolean {
  const fe = fieldEval(field);
  if (!fe || fe.errors[props.previewLevel]) return false;
  return fe.values[props.previewLevel] !== fe.baseValue;
}

function onBaseInput(key: string, event: Event): void {
  emit("update-base", key, (event.target as HTMLInputElement).value);
}

function onRuleInput(key: string, value: string): void {
  emit("update-rule", key, value);
}

function toggleBoolBase(field: FieldDef): void {
  const fe = fieldEval(field);
  const current = (fe?.rawBase ?? field.original).trim().toLowerCase() === "true";
  emit("update-base", field.key, current ? "false" : "true");
}

function fieldSub(field: FieldDef): string {
  if (field.tag === "element") return `mix_matrix.element[${field.occurrence}] · ${field.attr}`;
  const showAttr = field.editableAttrCount > 1 || field.attr !== "value";
  return showAttr ? `${field.tag} · ${field.attr}` : field.tag;
}

function inputModeFor(field: FieldDef): "decimal" | "text" {
  return field.kind === "number" ? "decimal" : "text";
}

function baseDisplay(field: FieldDef): string {
  return fieldEval(field)?.rawBase ?? field.original;
}

function baseError(field: FieldDef): string | undefined {
  return fieldEval(field)?.baseError;
}

function ruleError(field: FieldDef): string | undefined {
  return fieldEval(field)?.ruleError;
}

function baseWarning(field: FieldDef): string | undefined {
  const fe = fieldEval(field);
  if (!fe || fe.baseError) return undefined;
  return fe.baseWarning;
}

function resultWarning(field: FieldDef): string | undefined {
  const fe = fieldEval(field);
  if (!fe || fe.errors[props.previewLevel]) return undefined;
  return fe.warnings[props.previewLevel];
}

function baseConversion(field: FieldDef): string | null {
  const fe = fieldEval(field);
  if (!fe || fe.baseError) return null;
  return fieldValueConversion(field, fe.baseValue);
}

function resultConversion(field: FieldDef): string | null {
  const fe = fieldEval(field);
  if (!fe || fe.errors[props.previewLevel]) return null;
  return fieldValueConversion(field, fe.values[props.previewLevel]);
}

function ruleRangeWarning(field: FieldDef): { level: number; message: string } | null {
  const fe = fieldEval(field);
  if (!fe || fe.parsedRule.kind === "none" || fe.ruleError) return null;
  for (const level of LEVELS) {
    if (fe.warnings[level] && fe.values[level] !== fe.baseValue) {
      return { level, message: fe.warnings[level] };
    }
  }
  return null;
}

function resultTitle(field: FieldDef): string {
  const error = resultError(field);
  if (error) return error;
  const warning = resultWarning(field);
  if (warning) return warning;
  const raw = resultValue(field);
  const conversion = resultConversion(field);
  return conversion ? `${raw}（${conversion}）` : raw;
}

function ruleWarningShort(field: FieldDef): string {
  const warning = ruleRangeWarning(field);
  return warning ? `L${warning.level} 超限` : "";
}

function ruleWarningTitle(field: FieldDef): string {
  return ruleRangeWarning(field)?.message ?? "";
}

function ruleWarningText(field: FieldDef): string {
  const warning = ruleRangeWarning(field);
  return warning ? `L${warning.level} ${warning.message}` : "";
}

function importedLevels(field: FieldDef): number[] {
  return fieldEval(field)?.importedLevels ?? [];
}

function importedTitle(field: FieldDef): string {
  const levels = importedLevels(field);
  if (levels.length === 0) return "";
  const shown =
    levels.length <= 6
      ? levels.map((level) => `L${level}`).join("、")
      : `L${levels[0]}–L${levels[levels.length - 1]} 等 ${levels.length} 级`;
  return `该字段在 ${shown} 使用从文件导入的数值（未设规则时保留，设置变换规则后由规则覆盖）。点击可清除导入值，使各级跟随基准。`;
}

function rowHasError(row: BandRow): boolean {
  return Object.values(row.fields).some((field) => {
    const fe = fieldEval(field);
    return Boolean(fe?.baseError || fe?.ruleError);
  });
}

watch(
  () => props.focusedKey,
  async (key) => {
    if (!key) return;
    await nextTick();
    const element = document.getElementById(fieldDomId(key));
    element?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
  },
);
</script>

<template>
  <div class="field-editor">
    <div class="editor-toolbar">
      <div class="search-box">
        <span class="search-icon"><Icon name="search" :size="15" /></span>
        <input
          v-model="searchText"
          type="text"
          class="search-input"
          placeholder="筛选字段：名称、XML 标签、当前规则…"
          aria-label="筛选字段"
          spellcheck="false"
          autocomplete="off"
        />
        <button
          v-if="searchText"
          type="button"
          class="search-clear"
          aria-label="清空筛选"
          @click="searchText = ''"
        >
          <Icon name="x" :size="13" />
        </button>
      </div>
      <button
        type="button"
        class="filter-chip"
        :class="{ active: onlyRules }"
        :aria-pressed="onlyRules"
        @click="onlyRules = !onlyRules"
      >
        <span class="chip-dot"></span>
        仅看已设规则
      </button>
      <div class="toolbar-stats">
        <span v-if="query || onlyRules" class="stat">
          显示 <strong>{{ visibleFieldCount }}</strong> / {{ info.fields.length }}
        </span>
        <span class="stat">
          已选 <strong>{{ selectedKeys.length }}</strong>
        </span>
      </div>
    </div>

    <div class="legend-row">
      <span class="legend-item">
        <span class="legend-token delta">Δ</span>
        数字 = 每级步进 <code>base + Δ × (level − 7)</code>
      </span>
      <span class="legend-item">
        <span class="legend-token fn">ƒ</span>
        函数 = 每级直接求值 <code>f(base, level, offset)</code>
      </span>
      <span class="legend-item subtle">未设规则的字段在所有级别沿用基准值</span>
      <span class="legend-item subtle">单位与限幅来自逆向文档 · 超限提示不阻止保存</span>
    </div>

    <div v-if="filteredGroups.length === 0" class="empty-filter">
      <span class="empty-icon"><Icon name="search" :size="22" /></span>
      <strong>没有匹配的字段</strong>
      <p v-if="onlyRules && !query">当前调音还没有设置任何变换规则。在上方或右侧“变换规律”面板中填写数字或函数即可创建规则。</p>
      <p v-else>尝试更换关键词，或清空筛选条件。</p>
      <button
        type="button"
        class="ghost-button"
        @click="
          searchText = '';
          onlyRules = false;
        "
      >
        清空筛选
      </button>
    </div>

    <section
      v-for="item in filteredGroups"
      :key="item.group.id"
      class="group-card"
      :class="`group-${item.group.id}`"
    >
      <header class="group-head">
        <span class="group-icon"><Icon :name="item.group.icon" :size="18" /></span>
        <div class="group-titles">
          <div class="group-title-line">
            <h2>{{ item.group.title }}</h2>
            <code class="group-subtitle">{{ item.group.subtitle }}</code>
          </div>
          <p>{{ item.group.description }}</p>
        </div>
        <div class="group-actions">
          <span class="group-count">{{ item.fields.length }} 字段</span>
          <button
            type="button"
            class="mini-button"
            @click="toggleSelection(item.fields.map((field) => field.key))"
          >
            {{ allSelected(item.fields.map((field) => field.key)) ? "取消选择" : "全选本组" }}
          </button>
        </div>
      </header>

      <!-- Band tables -->
      <div v-if="item.group.kind === 'bands'" class="band-table-wrap">
        <table class="band-table">
          <colgroup>
            <col class="col-check" />
            <col class="col-freq" />
            <template v-for="attr in item.group.columns" :key="attr">
              <col class="col-base" />
              <col class="col-rule" />
              <col v-if="attr !== 'isolated_band'" class="col-result" />
            </template>
          </colgroup>
          <thead>
            <tr class="band-head-main">
              <th class="col-check" rowspan="2">
                <CheckBox
                  :checked="allSelected(item.fields.map((field) => field.key))"
                  :indeterminate="someSelected(item.fields.map((field) => field.key))"
                  label="选择本组全部字段"
                  @change="toggleSelection(item.fields.map((field) => field.key))"
                />
              </th>
              <th class="col-freq" rowspan="2">
                <span class="head-main">频段</span>
                <span class="head-sub">frequency</span>
              </th>
              <th
                v-for="attr in item.group.columns"
                :key="attr"
                :colspan="attr === 'isolated_band' ? 2 : 3"
                class="col-attr"
              >
                <span class="attr-token">{{ attr }}</span>
                <span class="attr-cn">{{ attrLabel(attr) }}</span>
                <span
                  v-if="columnMeta(item.group, attr)"
                  class="attr-unit"
                  :title="columnMeta(item.group, attr)?.hint ?? columnMeta(item.group, attr)?.range"
                >
                  {{ columnMeta(item.group, attr)?.badge }} · {{ columnMeta(item.group, attr)?.range }}
                </span>
              </th>
            </tr>
            <tr class="band-head-sub">
              <template v-for="attr in item.group.columns" :key="attr">
                <th class="col-base"><span>基准</span></th>
                <th class="col-rule"><span>变换规则</span></th>
                <th v-if="attr !== 'isolated_band'" class="col-result">
                  <span>L{{ previewLevel }} 结果</span>
                </th>
              </template>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in item.bandRows"
              :key="row.rowKey"
              class="band-row"
              :class="{
                selected: allSelected(Object.values(row.fields).map((field) => field.key)),
                'has-error': rowHasError(row),
              }"
            >
              <td class="col-check">
                <CheckBox
                  :checked="allSelected(Object.values(row.fields).map((field) => field.key))"
                  :indeterminate="someSelected(Object.values(row.fields).map((field) => field.key))"
                  :label="`选择 ${row.identifier} 频段`"
                  @change="toggleRow(row)"
                />
              </td>
              <td class="col-freq">
                <span class="freq-value">{{ row.frequency }}</span>
                <span class="freq-unit">Hz</span>
              </td>
              <template v-for="attr in item.group.columns" :key="attr">
                <template v-if="row.fields[attr]">
                  <td class="cell cell-base">
                    <button
                      v-if="row.fields[attr].kind === 'bool'"
                      type="button"
                      class="bool-toggle compact"
                      :class="{ on: baseDisplay(row.fields[attr]).trim() === 'true' }"
                      :title="`${row.fields[attr].label} · ${attr} 基准值`"
                      @click="toggleBoolBase(row.fields[attr])"
                    >
                      <span class="bool-dot"></span>
                      {{ baseDisplay(row.fields[attr]).trim() === "true" ? "true" : "false" }}
                    </button>
                    <input
                      v-else
                      class="base-input mono"
                      :class="{ invalid: baseError(row.fields[attr]) }"
                      type="text"
                      :inputmode="inputModeFor(row.fields[attr])"
                      :value="baseDisplay(row.fields[attr])"
                      :title="baseError(row.fields[attr]) ?? `${row.fields[attr].label} · ${attr}`"
                      :aria-label="`${row.fields[attr].label} ${attr} 基准值`"
                      spellcheck="false"
                      autocomplete="off"
                      @input="onBaseInput(row.fields[attr].key, $event)"
                    />
                    <div v-if="baseError(row.fields[attr])" class="cell-error" :title="baseError(row.fields[attr])">
                      {{ baseError(row.fields[attr]) }}
                    </div>
                    <div v-if="baseConversion(row.fields[attr])" class="unit-conv">
                      {{ baseConversion(row.fields[attr]) }}
                    </div>
                    <button
                      v-if="importedLevels(row.fields[attr]).length > 0"
                      type="button"
                      class="imported-chip"
                      :title="importedTitle(row.fields[attr])"
                      @click="emit('clear-imported', [row.fields[attr].key])"
                    >
                      导入 {{ importedLevels(row.fields[attr]).length }} 级
                    </button>
                    <div
                      v-if="baseWarning(row.fields[attr])"
                      class="cell-warning compact"
                      :title="baseWarning(row.fields[attr])"
                    >
                      ! {{ baseWarning(row.fields[attr]) }}
                    </div>
                  </td>
                  <td
                    :id="fieldDomId(row.fields[attr].key)"
                    class="cell cell-rule"
                    :class="{ 'is-focused': focusedKey === row.fields[attr].key }"
                  >
                    <RuleInput
                      :model-value="draft.ruleInputs[row.fields[attr].key] ?? ''"
                      :parsed="fieldEval(row.fields[attr]).parsedRule"
                      :error="ruleError(row.fields[attr])"
                      :aria-label="`${row.fields[attr].label} ${attr} 变换规则`"
                      @update:model-value="onRuleInput(row.fields[attr].key, $event)"
                    />
                    <div v-if="ruleError(row.fields[attr])" class="cell-error" :title="ruleError(row.fields[attr])">
                      {{ ruleError(row.fields[attr]) }}
                    </div>
                    <div
                      v-else-if="ruleRangeWarning(row.fields[attr])"
                      class="cell-warning compact"
                      :title="ruleWarningTitle(row.fields[attr])"
                    >
                      {{ ruleWarningShort(row.fields[attr]) }}
                    </div>
                  </td>
                  <td
                    v-if="attr !== 'isolated_band'"
                    class="cell cell-result"
                    :class="{
                      changed: isChanged(row.fields[attr]),
                      error: Boolean(resultError(row.fields[attr])),
                      warning: Boolean(resultWarning(row.fields[attr])),
                    }"
                    :title="resultTitle(row.fields[attr])"
                  >
                    <div class="result-line">
                      <span
                        v-if="resultWarning(row.fields[attr]) && !resultError(row.fields[attr])"
                        class="warn-mark"
                      >!</span>
                      <span v-if="resultError(row.fields[attr])">错误</span>
                      <span v-else>{{ shortValue(resultValue(row.fields[attr]), 16) }}</span>
                    </div>
                    <div
                      v-if="!resultError(row.fields[attr]) && resultConversion(row.fields[attr])"
                      class="unit-conv"
                    >
                      {{ resultConversion(row.fields[attr]) }}
                    </div>
                  </td>
                </template>
                <template v-else>
                  <td class="cell cell-base muted">—</td>
                  <td class="cell cell-rule muted">—</td>
                  <td v-if="attr !== 'isolated_band'" class="cell cell-result muted">—</td>
                </template>
              </template>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Regular field list -->
      <div v-else class="field-table">
        <div class="field-table-head">
          <span class="col-check"></span>
          <span>参数</span>
          <span>基准值 <em>L{{ LEVEL_CENTER }}</em></span>
          <span>变换规则 <em>Δ 数字 / ƒ 函数</em></span>
          <span>L{{ previewLevel }} 结果</span>
        </div>
        <div
          v-for="field in item.fields"
          :id="fieldDomId(field.key)"
          :key="field.key"
          class="field-row"
          :class="{
            selected: selectedSet.has(field.key),
            'is-focused': focusedKey === field.key,
            'has-error': Boolean(baseError(field) || ruleError(field)),
          }"
        >
          <span class="col-check">
            <CheckBox
              :checked="selectedSet.has(field.key)"
              :label="`选择字段 ${field.label}`"
              @change="toggleSelection([field.key])"
            />
          </span>

          <div class="field-name">
            <div class="name-line">
              <span class="field-label">{{ field.label }}</span>
              <span v-if="field.kind === 'vector'" class="kind-badge">数组</span>
              <span v-else-if="field.kind === 'bool'" class="kind-badge bool">开关</span>
              <button
                v-if="importedLevels(field).length > 0"
                type="button"
                class="imported-chip"
                :title="importedTitle(field)"
                @click="emit('clear-imported', [field.key])"
              >
                导入 {{ importedLevels(field).length }} 级
              </button>
            </div>
            <code class="name-sub">{{ fieldSub(field) }}</code>
            <div v-if="displayMetaMap[field.key]" class="field-meta-line">
              <span class="unit-badge">{{ displayMetaMap[field.key]?.badge }}</span>
              <span
                class="unit-range"
                :title="displayMetaMap[field.key]?.hint ?? displayMetaMap[field.key]?.range"
              >
                {{ displayMetaMap[field.key]?.range }}
              </span>
              <span
                v-if="displayMetaMap[field.key]?.hint"
                class="hint-dot"
                :title="displayMetaMap[field.key]?.hint"
              >
                <Icon name="info" :size="11" />
              </span>
            </div>
          </div>

          <div class="field-base">
            <button
              v-if="field.kind === 'bool'"
              type="button"
              class="bool-toggle"
              :class="{ on: baseDisplay(field).trim() === 'true' }"
              @click="toggleBoolBase(field)"
            >
              <span class="bool-dot"></span>
              {{ baseDisplay(field).trim() === "true" ? "true" : "false" }}
            </button>
            <input
              v-else
              class="base-input"
              :class="{ mono: field.kind !== 'text', invalid: baseError(field), vector: field.kind === 'vector' }"
              type="text"
              :inputmode="inputModeFor(field)"
              :value="baseDisplay(field)"
              :title="baseError(field) ?? baseDisplay(field)"
              :aria-label="`${field.label} 基准值`"
              spellcheck="false"
              autocomplete="off"
              @input="onBaseInput(field.key, $event)"
            />
            <div v-if="baseError(field)" class="cell-error" :title="baseError(field)">
              {{ baseError(field) }}
            </div>
            <div v-if="baseConversion(field)" class="unit-conv">= {{ baseConversion(field) }}</div>
            <div v-if="baseWarning(field)" class="cell-warning" :title="baseWarning(field)">
              <Icon name="alert" :size="10" />
              <span>{{ baseWarning(field) }}</span>
            </div>
          </div>

          <div class="field-rule">
            <RuleInput
              :model-value="draft.ruleInputs[field.key] ?? ''"
              :parsed="fieldEval(field).parsedRule"
              :error="ruleError(field)"
              :aria-label="`${field.label} 变换规则`"
              @update:model-value="onRuleInput(field.key, $event)"
            />
            <div v-if="ruleError(field)" class="cell-error" :title="ruleError(field)">
              {{ ruleError(field) }}
            </div>
            <div v-else-if="ruleRangeWarning(field)" class="cell-warning" :title="ruleWarningTitle(field)">
              <Icon name="alert" :size="10" />
              <span>{{ ruleWarningText(field) }}</span>
            </div>
          </div>

          <div
            class="field-result"
            :class="{
              changed: isChanged(field),
              error: Boolean(resultError(field)),
              warning: Boolean(resultWarning(field)),
            }"
            :title="resultTitle(field)"
          >
            <div class="result-line">
              <span v-if="resultWarning(field) && !resultError(field)" class="warn-mark">!</span>
              <span v-if="resultError(field)">错误</span>
              <span v-else>{{ shortValue(resultValue(field), 16) }}</span>
            </div>
            <div
              v-if="!resultError(field) && resultConversion(field)"
              class="unit-conv"
            >
              = {{ resultConversion(field) }}
            </div>
          </div>

          <details v-if="vectorDetailsMap[field.key]" class="vector-details">
            <summary class="vd-summary">
              <span class="vd-summary-title">
                <Icon name="layers" :size="12" />
                分量单位与限幅
              </span>
              <span class="vd-summary-layout">{{ vectorDetailsMap[field.key]?.layoutLabel }}</span>
              <span class="vd-chevron"><Icon name="chevron-down" :size="13" /></span>
            </summary>
            <div class="vd-body">
              <table class="vd-table">
                <thead>
                  <tr>
                    <th>分量</th>
                    <th>单位</th>
                    <th>范围</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="detail in vectorDetailsMap[field.key]?.items ?? []" :key="detail.key">
                    <td class="vd-label">{{ detail.label }}</td>
                    <td class="vd-unit"><span class="unit-badge">{{ detail.badge }}</span></td>
                    <td class="vd-range">{{ detail.range }}</td>
                    <td class="vd-hint">{{ detail.hint ?? "—" }}</td>
                  </tr>
                </tbody>
              </table>
              <p v-if="vectorDetailsMap[field.key]?.note" class="vd-note">
                {{ vectorDetailsMap[field.key]?.note }}
              </p>
              <p v-if="vectorDetailsMap[field.key]?.hint" class="vd-note">
                {{ vectorDetailsMap[field.key]?.hint }}
              </p>
            </div>
          </details>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.field-editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 24px;
}

.editor-toolbar {
  position: sticky;
  top: 0;
  z-index: 12;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0 10px;
  background: linear-gradient(
    to bottom,
    var(--bg-main) 0%,
    var(--bg-main) 82%,
    rgba(11, 14, 20, 0) 100%
  );
}

.search-box {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
}

.search-icon {
  position: absolute;
  left: 10px;
  display: inline-flex;
  color: var(--text-faint);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 34px;
  padding: 0 30px 0 32px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
  color: var(--text);
  font-size: 12.5px;
  outline: none;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.search-input::placeholder {
  color: var(--text-faint);
}

.search-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.search-clear {
  position: absolute;
  right: 7px;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.search-clear:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.filter-chip {
  flex: none;
  height: 34px;
  padding: 0 11px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    color 0.15s ease;
  white-space: nowrap;
}

.filter-chip:hover {
  border-color: var(--border-strong);
  color: var(--text);
}

.filter-chip .chip-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-faint);
}

.filter-chip.active {
  color: var(--fn);
  border-color: rgba(177, 140, 255, 0.36);
  background: rgba(177, 140, 255, 0.08);
}

.filter-chip.active .chip-dot {
  background: var(--fn);
  box-shadow: 0 0 8px var(--fn);
}

.toolbar-stats {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 2px 0 4px;
  white-space: nowrap;
}

.stat {
  font-size: 11px;
  color: var(--text-faint);
}

.stat strong {
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-weight: 600;
}

.legend-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.018);
  font-size: 11px;
  color: var(--text-muted);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  line-height: 1.5;
}

.legend-item code {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-secondary);
}

.legend-item.subtle {
  color: var(--text-faint);
}

.legend-token {
  width: 18px;
  height: 18px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
}

.legend-token.delta {
  color: var(--delta);
  background: var(--delta-soft);
}

.legend-token.fn {
  color: var(--fn);
  background: var(--fn-soft);
}

/* Empty state */
.empty-filter {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 44px 24px;
  border-radius: var(--radius-lg);
  border: 1px dashed var(--border-strong);
  background: rgba(255, 255, 255, 0.015);
  text-align: center;
  color: var(--text-muted);
}

.empty-icon {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-raised);
  color: var(--text-muted);
  margin-bottom: 4px;
}

.empty-filter strong {
  color: var(--text);
  font-size: 13px;
}

.empty-filter p {
  max-width: 420px;
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.65;
}

/* Group cards */
.group-card {
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  background: var(--bg-panel);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.025) inset;
  overflow: hidden;
}

.group-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 13px 14px 12px;
  border-bottom: 1px solid var(--border);
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.022), rgba(255, 255, 255, 0));
}

.group-icon {
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  background: rgba(90, 209, 230, 0.08);
  border: 1px solid rgba(90, 209, 230, 0.16);
}

.group-regulator-bands .group-icon,
.group-bass .group-icon {
  color: var(--fn);
  background: rgba(177, 140, 255, 0.08);
  border-color: rgba(177, 140, 255, 0.16);
}

.group-regulator .group-icon,
.group-spatial .group-icon {
  color: var(--delta);
  background: rgba(245, 184, 92, 0.08);
  border-color: rgba(245, 184, 92, 0.16);
}

.group-titles {
  flex: 1;
  min-width: 0;
}

.group-title-line {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 9px;
}

.group-title-line h2 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 650;
  color: var(--text);
  letter-spacing: 0.01em;
}

.group-subtitle {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-faint);
}

.group-titles p {
  margin: 3px 0 0;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--text-muted);
}

.group-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 2px;
}

.group-count {
  font-size: 10.5px;
  color: var(--text-faint);
  font-family: var(--font-mono);
  white-space: nowrap;
}

.mini-button {
  height: 26px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--bg-raised);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease,
    background 0.15s ease;
  white-space: nowrap;
}

.mini-button:hover {
  border-color: rgba(90, 209, 230, 0.4);
  color: var(--text);
  background: var(--bg-hover);
}

/* Band table */
.band-table-wrap {
  overflow-x: auto;
  padding: 4px 4px 6px;
}

.band-table {
  width: 100%;
  min-width: 620px;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
}

.band-table th {
  font-weight: 500;
  color: var(--text-muted);
  text-align: left;
  padding: 6px 6px;
}

.band-head-main th {
  padding-top: 8px;
  padding-bottom: 3px;
  border-bottom: 1px solid var(--border);
}

.band-head-sub th {
  padding-top: 2px;
  padding-bottom: 7px;
  font-size: 10px;
  color: var(--text-faint);
  border-bottom: 1px solid var(--border);
}

.col-check {
  width: 34px;
  text-align: center !important;
  padding-left: 8px !important;
  padding-right: 2px !important;
}

.col-freq {
  width: 68px;
}

.band-head-main .col-check,
.band-head-main .col-freq {
  vertical-align: middle;
}

.head-main {
  display: block;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-secondary);
  line-height: 1.3;
}

.head-sub {
  display: block;
  font-family: var(--font-mono);
  font-size: 9.5px;
  color: var(--text-faint);
  margin-top: 1px;
}

.col-attr {
  text-align: center !important;
  border-left: 1px solid var(--border);
}

.attr-token {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text);
}

.attr-cn {
  margin-left: 6px;
  font-size: 10.5px;
  color: var(--text-muted);
}

.attr-unit {
  display: block;
  margin-top: 2px;
  font-family: var(--font-sans);
  font-size: 9.5px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--text-faint);
  white-space: normal;
}

/* Column widths for band tables */
.group-optimizer-bands .col-base {
  width: 70px;
}
.group-optimizer-bands .col-rule {
  width: 142px;
}
.group-optimizer-bands .col-result {
  width: 74px;
}
.group-optimizer-bands .col-freq {
  width: 66px;
}
.group-optimizer-bands .col-check {
  width: 34px;
}

.group-regulator-bands .col-base {
  width: 60px;
}
.group-regulator-bands .col-rule {
  width: 112px;
}
.group-regulator-bands .col-result {
  width: 60px;
}
.group-regulator-bands .col-freq {
  width: 58px;
}
.group-regulator-bands .col-check {
  width: 30px;
}

.band-head-sub .col-base,
.band-head-sub .col-rule,
.band-head-sub .col-result {
  font-family: var(--font-sans);
}

.band-row td {
  padding: 5px 6px;
  vertical-align: middle;
  border-bottom: 1px solid rgba(255, 255, 255, 0.035);
  transition: background 0.12s ease;
}

.band-row:last-child td {
  border-bottom: 0;
}

.band-row:hover td {
  background: rgba(255, 255, 255, 0.022);
}

.band-row.selected td {
  background: rgba(90, 209, 230, 0.045);
}

.band-row.selected .cell-rule {
  box-shadow: inset 2px 0 0 rgba(90, 209, 230, 0.35);
}

.band-row .col-freq {
  font-family: var(--font-mono);
  white-space: nowrap;
}

.freq-value {
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
}

.freq-unit {
  margin-left: 2px;
  font-size: 9.5px;
  color: var(--text-faint);
}

.cell {
  min-width: 0;
}

.cell.muted {
  color: var(--text-faint);
  text-align: center;
}

.cell-base .base-input {
  width: 100%;
}

.cell-rule {
  border-radius: 6px;
}

.cell-result {
  text-align: right;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-secondary);
  white-space: normal;
}

.cell-result .result-line,
.field-result .result-line {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 3px;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cell-result.changed {
  color: var(--success);
}

.cell-result.warning,
.field-result.warning {
  color: var(--delta);
}

.cell-result.error {
  color: var(--danger);
  font-family: var(--font-sans);
  font-size: 10.5px;
}

.cell-error {
  margin-top: 3px;
  font-size: 10px;
  line-height: 1.35;
  color: var(--danger);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-warning {
  margin-top: 3px;
  display: flex;
  align-items: flex-start;
  gap: 3px;
  font-size: 10px;
  line-height: 1.35;
  color: var(--delta);
}

.cell-warning svg {
  flex: none;
  margin-top: 1px;
}

.cell-warning span {
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.cell-warning.compact {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cell-warning.compact svg {
  display: none;
}

.unit-conv {
  margin-top: 2px;
  font-family: var(--font-mono);
  font-size: 9.5px;
  line-height: 1.3;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cell-base .unit-conv {
  text-align: left;
}

.cell-result .unit-conv,
.field-result .unit-conv {
  color: var(--text-faint);
}

.cell-result.changed .unit-conv {
  color: rgba(110, 231, 168, 0.72);
}

.cell-result.warning .unit-conv,
.field-result.warning .unit-conv {
  color: rgba(245, 184, 92, 0.85);
}

/* Regular field table */
.field-table-head,
.field-row {
  display: grid;
  grid-template-columns:
    28px minmax(140px, 1.1fr) minmax(132px, 0.95fr) minmax(146px, 1.1fr)
    minmax(82px, 0.62fr);
  align-items: start;
  column-gap: 10px;
  padding: 0 14px;
}

.field-table-head {
  align-items: center;
  padding-top: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
  font-size: 10.5px;
  color: var(--text-faint);
  background: rgba(255, 255, 255, 0.012);
}

.field-table-head em {
  font-style: normal;
  font-family: var(--font-mono);
  font-size: 9.5px;
  color: var(--text-faint);
  opacity: 0.75;
  margin-left: 3px;
}

.field-row {
  padding-top: 9px;
  padding-bottom: 9px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.04);
  transition:
    background 0.14s ease,
    box-shadow 0.14s ease;
}

.field-row:last-child {
  border-bottom: 0;
}

.field-row:hover {
  background: rgba(255, 255, 255, 0.022);
}

.field-row.selected {
  background: rgba(90, 209, 230, 0.04);
  box-shadow: inset 2px 0 0 rgba(90, 209, 230, 0.45);
}

.field-row .col-check {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px 0 0 !important;
}

.field-name {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 1px;
}

.name-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  min-width: 0;
}

.field-label {
  font-size: 12.5px;
  font-weight: 550;
  color: var(--text);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.name-sub {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-faint);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.field-meta-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 5px;
  margin-top: 3px;
  min-width: 0;
}

.unit-badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(90, 209, 230, 0.08);
  border: 1px solid rgba(90, 209, 230, 0.16);
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 9.5px;
  line-height: 1.4;
  white-space: nowrap;
}

.unit-range {
  min-width: 0;
  font-size: 9.5px;
  line-height: 1.45;
  color: var(--text-faint);
  overflow-wrap: anywhere;
}

.hint-dot {
  flex: none;
  display: inline-flex;
  color: var(--text-faint);
  cursor: help;
}

.hint-dot:hover {
  color: var(--accent);
}

.kind-badge {
  flex: none;
  font-size: 9.5px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(177, 140, 255, 0.1);
  color: var(--fn);
  border: 1px solid rgba(177, 140, 255, 0.16);
  line-height: 1.4;
}

.kind-badge.bool {
  background: rgba(90, 209, 230, 0.08);
  color: var(--accent);
  border-color: rgba(90, 209, 230, 0.16);
}

.imported-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  margin-top: 2px;
  border-radius: 4px;
  border: 1px solid rgba(110, 231, 168, 0.28);
  background: rgba(110, 231, 168, 0.08);
  color: var(--success);
  font-family: var(--font-sans);
  font-size: 9px;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease;
}

.imported-chip:hover {
  border-color: rgba(255, 107, 129, 0.45);
  background: var(--danger-soft);
  color: #ff9caa;
}

.name-line .imported-chip {
  margin-top: 0;
}

.field-base,
.field-rule {
  min-width: 0;
}

.base-input {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text);
  font-size: 12.5px;
  outline: none;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.base-input.mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.base-input.vector {
  font-size: 11px;
  color: var(--text-secondary);
}

.base-input:hover {
  border-color: var(--border-strong);
}

.base-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
  background: var(--bg-input-focus);
}

.base-input.invalid {
  border-color: var(--danger);
  background: var(--danger-soft);
}

.field-rule .cell-rule,
.field-row.is-focused {
  scroll-margin-top: 80px;
}

.field-result {
  min-width: 0;
  padding-top: 7px;
  text-align: right;
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--text-muted);
}

.field-result.changed {
  color: var(--success);
  font-weight: 600;
}

.field-result.error {
  color: var(--danger);
  font-family: var(--font-sans);
  font-size: 11px;
}

.warn-mark {
  flex: none;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--delta-soft);
  color: var(--delta);
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
}

/* Structured vector component details */
.vector-details {
  grid-column: 1 / -1;
  min-width: 0;
  margin-top: 2px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.018);
}

.vd-summary {
  list-style: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 9px;
  cursor: pointer;
  user-select: none;
  font-size: 10.5px;
  color: var(--text-muted);
}

.vd-summary::-webkit-details-marker {
  display: none;
}

.vd-summary:hover {
  color: var(--text-secondary);
}

.vd-summary-title {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--accent);
  font-weight: 550;
}

.vd-summary-layout {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 9.5px;
}

.vd-chevron {
  flex: none;
  display: inline-flex;
  color: var(--text-faint);
  transition: transform 0.16s ease;
}

.vector-details[open] .vd-chevron {
  transform: rotate(180deg);
}

.vd-body {
  padding: 2px 9px 9px;
  border-top: 1px solid var(--border);
  overflow-x: auto;
}

.vd-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 10.5px;
  line-height: 1.5;
}

.vd-table th {
  text-align: left;
  font-weight: 500;
  font-size: 9.5px;
  color: var(--text-faint);
  padding: 6px 8px 4px 0;
  white-space: nowrap;
}

.vd-table td {
  padding: 5px 8px 5px 0;
  vertical-align: top;
  border-top: 1px solid rgba(255, 255, 255, 0.04);
  color: var(--text-muted);
}

.vd-label {
  white-space: nowrap;
  color: var(--text-secondary) !important;
  font-weight: 550;
}

.vd-unit {
  white-space: nowrap;
}

.vd-range {
  min-width: 150px;
  color: var(--text-secondary) !important;
}

.vd-hint {
  min-width: 180px;
  color: var(--text-faint) !important;
}

.vd-note {
  margin: 6px 0 0;
  font-size: 10px;
  line-height: 1.55;
  color: var(--text-faint);
}

/* Bool toggle */
.bool-toggle {
  height: 32px;
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11.5px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease,
    background 0.15s ease;
}

.bool-toggle:hover {
  border-color: var(--border-strong);
}

.bool-toggle .bool-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-faint);
  transition:
    background 0.15s ease,
    box-shadow 0.15s ease;
}

.bool-toggle.on {
  color: var(--accent);
  border-color: rgba(90, 209, 230, 0.35);
  background: rgba(90, 209, 230, 0.08);
}

.bool-toggle.on .bool-dot {
  background: var(--accent);
  box-shadow: 0 0 7px rgba(90, 209, 230, 0.6);
}

.bool-toggle.compact {
  height: 30px;
  padding: 0 5px;
  font-size: 10.5px;
  gap: 4px;
}

/* Focus highlight */
.is-focused {
  animation: fieldPulse 1.8s ease;
}

.field-row.is-focused {
  background: rgba(245, 184, 92, 0.08);
  box-shadow: inset 2px 0 0 var(--delta);
}

.field-row.is-focused .field-rule .rule-input {
  border-color: var(--delta);
  box-shadow: 0 0 0 3px rgba(245, 184, 92, 0.15);
}

.cell-rule.is-focused .rule-input {
  border-color: var(--delta);
  box-shadow: 0 0 0 3px rgba(245, 184, 92, 0.15);
}

@keyframes fieldPulse {
  0% {
    background-color: rgba(245, 184, 92, 0.18);
  }
  100% {
    background-color: rgba(245, 184, 92, 0);
  }
}

@media (max-width: 1260px) {
  .group-optimizer-bands .band-table,
  .group-regulator-bands .band-table {
    min-width: 540px;
  }

  .group-optimizer-bands .col-check,
  .group-regulator-bands .col-check {
    width: 28px;
  }

  .group-optimizer-bands .col-freq,
  .group-regulator-bands .col-freq {
    width: 54px;
  }

  .group-optimizer-bands .col-base,
  .group-regulator-bands .col-base {
    width: 56px;
  }

  .group-optimizer-bands .col-rule,
  .group-regulator-bands .col-rule {
    width: 118px;
  }

  .group-optimizer-bands .col-result,
  .group-regulator-bands .col-result {
    width: 58px;
  }

  .band-row td,
  .band-table th {
    padding-left: 4px;
    padding-right: 4px;
  }

  .field-table-head,
  .field-row {
    grid-template-columns:
      26px minmax(116px, 1fr) minmax(108px, 0.85fr) minmax(126px, 1fr)
      minmax(68px, 0.55fr);
    column-gap: 8px;
    padding-left: 10px;
    padding-right: 10px;
  }

  .toolbar-stats .stat:first-child {
    display: none;
  }

  .legend-item.subtle {
    display: none;
  }
}
</style>
