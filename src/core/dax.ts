import {
  cloneDocument,
  cloneNode,
  detectEol,
  elementChildren,
  findRootElement,
  firstElementChild,
  getAttr,
  isWhitespaceText,
  parseXml,
  removeAttr,
  serializeXml,
  setAttr,
  type XmlDocument,
  type XmlElement,
  type XmlNode,
} from "./xml.ts";
import {
  attrLabel,
  endpointLabel,
  GROUP_META,
  GROUP_ORDER,
  orientationLabel,
  tagLabel,
  tuningDisplayName,
} from "./labels.ts";
import { checkRangeViolation, getFieldUnitMeta, type FieldUnitMeta } from "./units.ts";
import { buildEditorMeta, insertEditorMeta, stripEditorMeta } from "./editorMeta.ts";

export const LEVEL_START = 1;
export const LEVEL_END = 15;
export const LEVEL_CENTER = 7;
export const LEVELS: number[] = Array.from(
  { length: LEVEL_END - LEVEL_START + 1 },
  (_, index) => LEVEL_START + index,
);

export type FieldKind = "number" | "vector" | "bool" | "text";

export interface PathSegment {
  tag: string;
  index: number;
}

export interface FieldDef {
  key: string;
  path: PathSegment[];
  attr: string;
  section: string;
  group: string;
  tag: string;
  tagLabel: string;
  attrLabel: string;
  label: string;
  identifier?: string;
  occurrence: number;
  editableAttrCount: number;
  kind: FieldKind;
  original: string;
  unitMeta?: FieldUnitMeta;
  /** Band frequency in Hz for band_optimizer / band_regulator fields. */
  frequency?: number;
  /** Zero-based band index for band fields, -1 for non-band fields. */
  bandIndex: number;
}

export interface BandRow {
  rowKey: string;
  frequency: string;
  identifier: string;
  fields: Record<string, FieldDef>;
}

export interface GroupDef {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  icon: string;
  kind: "bands" | "fields";
  fields: FieldDef[];
  bandRows: BandRow[];
  columns: string[];
}

export interface TuningInfo {
  name: string;
  displayName: string;
  endpointType: string;
  endpointTypeLabel: string;
  orientation: string;
  orientationLabel: string;
  tunedRate: string;
  outputChannels: string;
  attrs: Record<string, string>;
  variantLevels: number[];
  /**
   * Field values already present in the imported `_1 … _15` variant tunings,
   * keyed by level then field key. Only values differing from the base tuning
   * are stored so untouched fields keep following the base value.
   */
  variantValues: Record<number, Record<string, string>>;
  /**
   * Field keys that are absent in an imported variant tuning (for example the
   * shorter `_6 … _14` blocks in dax-default.xml). Regeneration keeps them
   * absent for fields without a rule so the file structure stays faithful.
   */
  variantMissingFields: Record<number, string[]>;
  fields: FieldDef[];
  groups: GroupDef[];
  deviceEndpointPort: string;
  defaultDeviceIdTemplate: string;
  defaultEnabled: boolean;
}

export interface DocumentAnalysis {
  infos: TuningInfo[];
  infoMap: Record<string, TuningInfo>;
  formatVersion: string;
  toolVersion: string;
  eol: "\r\n" | "\n";
  tuningCount: number;
}

export interface TuningDraft {
  baseValues: Record<string, string>;
  ruleInputs: Record<string, string>;
  /**
   * Per-level field values imported from existing `_1 … _15` tunings (or
   * edited per level). A field with no rule uses its level override when
   * present; setting a rule overrides these values for all levels.
   */
  levelOverrides: Record<number, Record<string, string>>;
  enabled: boolean;
  deviceIdTemplate: string;
}

/* -------------------------------------------------------------------------- */
/*                               Value analysis                               */
/* -------------------------------------------------------------------------- */

export function parseStrictNumber(raw: string): number | null {
  const text = raw.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function parseNumericList(raw: string): number[] | null {
  const parts = raw.split(",").map((part) => part.trim());
  if (parts.length < 2) return null;
  const numbers: number[] = [];
  for (const part of parts) {
    const value = parseStrictNumber(part);
    if (value === null) return null;
    numbers.push(value);
  }
  return numbers;
}

export function analyzeValue(raw: string): FieldKind {
  const trimmed = raw.trim();
  if (trimmed === "true" || trimmed === "false") return "bool";
  if (parseStrictNumber(trimmed) !== null) return "number";
  if (parseNumericList(trimmed) !== null) return "vector";
  return "text";
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) throw new Error("计算结果不是有限数值");
  const rounded = Math.round(value * 1e6) / 1e6;
  if (Object.is(rounded, -0) || rounded === 0) return "0";
  if (Math.abs(rounded) >= 1e21) throw new Error("数值超出支持范围");
  if (Number.isInteger(rounded)) return rounded.toFixed(0);
  return rounded.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

export function validateBaseValue(field: FieldDef, raw: string): string | null {
  const trimmed = raw.trim();
  switch (field.kind) {
    case "number":
      return parseStrictNumber(trimmed) === null ? "请输入有效的数值" : null;
    case "vector": {
      const list = parseNumericList(trimmed);
      if (!list) return "请输入以逗号分隔的数值列表（至少 2 项）";
      const expected = field.original.split(",").length;
      if (list.length !== expected) {
        return `需要 ${expected} 个数值，当前为 ${list.length} 个`;
      }
      return null;
    }
    case "bool":
      return trimmed === "true" || trimmed === "false" ? null : "请输入 true 或 false";
    case "text":
      return trimmed === "" ? "值不能为空" : null;
  }
}

export function normalizeBaseValue(field: FieldDef, raw: string): string {
  const trimmed = raw.trim();
  switch (field.kind) {
    case "number":
      return formatNumber(parseStrictNumber(trimmed) ?? 0);
    case "vector":
      return (parseNumericList(trimmed) ?? [0]).map(formatNumber).join(",");
    case "bool":
      return trimmed.toLowerCase();
    case "text":
      return trimmed;
  }
}

/** Normalizes a field value if it is valid for the field; returns null otherwise. */
export function normalizeFieldValue(field: FieldDef, raw: string): string | null {
  if (validateBaseValue(field, raw) !== null) return null;
  return normalizeBaseValue(field, raw);
}

/* -------------------------------------------------------------------------- */
/*                              Field extraction                              */
/* -------------------------------------------------------------------------- */

export function pathToKey(path: PathSegment[]): string {
  return path.map((segment) => `${segment.tag}[${segment.index}]`).join("/");
}

function makeFieldKey(path: PathSegment[], attr: string): string {
  return `${pathToKey(path)}@${attr}`;
}

function sectionForField(tag: string, section: string): string {
  if (section === "audio-optimizer-bands") return "optimizer-bands";
  if (section === "regulator-tuning") return "regulator-bands";
  if (section === "output-mode") return "spatial";
  if (tag.startsWith("virtual-bass") || tag.startsWith("bass-")) return "bass";
  if (tag.startsWith("regulator") || tag.startsWith("complex-equalizer")) return "regulator";
  if (
    tag.startsWith("virtualizer") ||
    tag.startsWith("speaker-virtualizer") ||
    tag.startsWith("advanced-speaker-virtualizer") ||
    tag.startsWith("volume-modeler") ||
    tag === "height-filter-mode"
  ) {
    return "spatial";
  }
  return "system";
}

function collectFields(tuning: XmlElement): FieldDef[] {
  const dataEl = firstElementChild(tuning, "data");
  if (!dataEl) return [];

  const dataIndex = elementChildren(tuning, "data").indexOf(dataEl);
  const dataPath: PathSegment[] = [{ tag: "data", index: dataIndex }];
  const fields: FieldDef[] = [];

  const walk = (parent: XmlElement, parentPath: PathSegment[], section: string): void => {
    const counts = new Map<string, number>();
    for (const child of elementChildren(parent)) {
      const occurrence = counts.get(child.name) ?? 0;
      counts.set(child.name, occurrence + 1);
      const path = [...parentPath, { tag: child.name, index: occurrence }];

      if (elementChildren(child).length > 0) {
        const nextSection = parent === dataEl ? child.name : section;
        walk(child, path, nextSection);
        continue;
      }

      const editableAttrs = child.attrs.filter(
        (attr) => attr.name !== "frequency" && attr.name !== "id" && attr.name !== "name",
      );
      if (editableAttrs.length === 0) continue;

      const frequency = getAttr(child, "frequency");
      const frequencyNumber =
        frequency !== undefined && parseStrictNumber(frequency) !== null
          ? Number(frequency)
          : undefined;
      const bandIndex = frequency !== undefined ? occurrence : -1;
      const identifier = frequency !== undefined ? `${frequency} Hz` : undefined;
      const group = sectionForField(child.name, section);
      const tagText = tagLabel(child.name);
      const singleValue = editableAttrs.length === 1 && editableAttrs[0].name === "value";

      for (const attr of editableAttrs) {
        const attrText = attrLabel(attr.name);
        let label: string;
        if (child.name === "element") {
          label = `混音矩阵元素 #${occurrence + 1}`;
        } else if (identifier !== undefined) {
          label = identifier;
        } else if (singleValue) {
          label = tagText;
        } else {
          label = `${tagText} · ${attrText}`;
        }

        const kind = analyzeValue(attr.value);
        const unitMeta: FieldUnitMeta | undefined =
          kind === "number" || kind === "vector"
            ? (getFieldUnitMeta(child.name, attr.name) ?? { base: { unit: "原始值" } })
            : undefined;

        fields.push({
          key: makeFieldKey(path, attr.name),
          path,
          attr: attr.name,
          section,
          group,
          tag: child.name,
          tagLabel: tagText,
          attrLabel: attrText,
          label,
          identifier,
          occurrence,
          editableAttrCount: editableAttrs.length,
          kind,
          original: attr.value,
          unitMeta,
          frequency: frequencyNumber,
          bandIndex,
        });
      }
    }
  };

  walk(dataEl, dataPath, "general");
  return fields;
}

function buildGroups(fields: FieldDef[]): GroupDef[] {
  const buckets = new Map<string, FieldDef[]>();
  for (const field of fields) {
    const bucket = buckets.get(field.group);
    if (bucket) bucket.push(field);
    else buckets.set(field.group, [field]);
  }

  const groups: GroupDef[] = [];
  for (const groupId of GROUP_ORDER) {
    const groupFields = buckets.get(groupId);
    const meta = GROUP_META[groupId];
    if (!groupFields || !meta) continue;

    if (groupId === "optimizer-bands" || groupId === "regulator-bands") {
      const rows = new Map<string, BandRow>();
      const columns: string[] = [];
      for (const field of groupFields) {
        const rowKey = pathToKey(field.path);
        let row = rows.get(rowKey);
        if (!row) {
          const frequency = field.identifier?.replace(/\s*Hz$/, "") ?? "";
          row = { rowKey, frequency, identifier: field.identifier ?? "", fields: {} };
          rows.set(rowKey, row);
        }
        row.fields[field.attr] = field;
        if (!columns.includes(field.attr)) columns.push(field.attr);
      }
      groups.push({
        ...meta,
        kind: "bands",
        fields: groupFields,
        bandRows: [...rows.values()],
        columns,
      });
    } else {
      groups.push({
        ...meta,
        kind: "fields",
        fields: groupFields,
        bandRows: [],
        columns: [],
      });
    }
  }
  return groups;
}

export function collectGroupsForFields(fields: FieldDef[]): GroupDef[] {
  return buildGroups(fields);
}

export function resolveElementPath(tuning: XmlElement, path: PathSegment[]): XmlElement | null {
  let current: XmlElement = tuning;
  for (const segment of path) {
    const matches = elementChildren(current, segment.tag);
    const next = matches[segment.index];
    if (!next) return null;
    current = next;
  }
  return current;
}

/* -------------------------------------------------------------------------- */
/*                         Device id template helpers                         */
/* -------------------------------------------------------------------------- */

export function basePrefix(baseName: string): string {
  return baseName.split("_")[0] || baseName;
}

export function renderDeviceId(template: string, baseName: string, level: number): string {
  const tuningName = `${baseName}_${level}`;
  return template
    .replace(/\{level\}/g, String(level))
    .replace(/\{name\}/g, tuningName)
    .replace(/\{base\}/g, baseName)
    .replace(/\{prefix\}/g, basePrefix(baseName));
}

export function validateDeviceTemplate(
  template: string,
  baseName: string,
): { ok: boolean; error?: string; rendered?: Record<number, string> } {
  const trimmed = template.trim();
  if (!trimmed) return { ok: false, error: "设备 ID 模板不能为空" };
  if (/\s/.test(trimmed)) return { ok: false, error: "设备 ID 模板不能包含空白字符" };
  const seen = new Set<string>();
  const rendered: Record<number, string> = {};
  for (const level of LEVELS) {
    const id = renderDeviceId(trimmed, baseName, level);
    if (!/^[A-Za-z0-9_.:-]+$/.test(id)) {
      return { ok: false, error: `生成的设备 ID “${id}” 包含不支持的字符` };
    }
    if (seen.has(id)) {
      return { ok: false, error: `设备 ID “${id}” 在多个级别重复，模板需要包含 {level}` };
    }
    seen.add(id);
    rendered[level] = id;
  }
  return { ok: true, rendered };
}

function inferDeviceIdTemplate(info: {
  name: string;
  variants: { level: number; deviceId?: string }[];
}): string {
  const fallback = `${info.name}_{level}`;
  if (info.variants.length === 0) return fallback;
  const preferred =
    info.variants.find((variant) => variant.level === LEVEL_END) ??
    info.variants.find((variant) => variant.level === LEVEL_CENTER) ??
    info.variants[0];
  if (!preferred.deviceId) return fallback;
  const levelText = String(preferred.level);
  const pattern = new RegExp(`(^|[^0-9])${levelText}([^0-9]|$)`);
  if (!pattern.test(preferred.deviceId)) return fallback;
  const template = preferred.deviceId.replace(pattern, "$1{level}$2");
  return validateDeviceTemplate(template, info.name).ok ? template : fallback;
}

/* -------------------------------------------------------------------------- */
/*                            Rule parse & evaluate                           */
/* -------------------------------------------------------------------------- */

export interface ParsedRule {
  kind: "none" | "delta" | "function" | "invalid";
  raw: string;
  text: string;
  delta?: number;
  expr?: string;
  error?: string;
}

interface CompiledFn {
  call(
    base: unknown,
    level: number,
    offset: number,
    frequency: number,
    bandIndex: number,
  ): unknown;
}

type CacheEntry = { ok: true; fn: CompiledFn } | { ok: false; error: string };

const fnCache = new Map<string, CacheEntry>();

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function round(value: number, digits = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return value;
  const safeDigits = Math.max(0, Math.min(12, Math.trunc(Number(digits) || 0)));
  return Number(value.toFixed(safeDigits));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Piecewise-linear interpolation over a table of [x, y] points (clamped at
 * both ends). With logX = true the x axis is interpolated logarithmically,
 * which is convenient for frequency response / equal-loudness curves.
 */
function interp(x: number, points: unknown, logX = false): number {
  if (typeof x !== "number" || !Number.isFinite(x)) {
    throw new Error("interp 的 x 必须为有限数值");
  }
  if (logX && !(x > 0)) {
    throw new Error("interp 对数插值时 x 必须大于 0（frequency 仅频段字段可用）");
  }
  if (!Array.isArray(points) || points.length === 0) {
    throw new Error("interp 需要非空的点表：[[x, y], ...]");
  }
  const clean: { x: number; y: number }[] = [];
  for (const point of points) {
    if (!Array.isArray(point) || point.length < 2) {
      throw new Error("interp 的点表格式应为 [[x, y], ...]");
    }
    const px = Number(point[0]);
    const py = Number(point[1]);
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
      throw new Error("interp 的点表必须只包含有限数值");
    }
    if (logX && !(px > 0)) {
      throw new Error("interp 对数插值要求点表的 x 均大于 0");
    }
    clean.push({ x: px, y: py });
  }
  clean.sort((a, b) => a.x - b.x);
  const project = (value: number): number => (logX ? Math.log10(value) : value);
  const tx = project(x);
  const first = clean[0];
  const last = clean[clean.length - 1];
  if (tx <= project(first.x)) return first.y;
  if (tx >= project(last.x)) return last.y;
  for (let index = 1; index < clean.length; index++) {
    const a = clean[index - 1];
    const b = clean[index];
    const ta = project(a.x);
    const tb = project(b.x);
    if (tx <= tb) {
      if (tb === ta) return b.y;
      return lerp(a.y, b.y, (tx - ta) / (tb - ta));
    }
  }
  return last.y;
}

type ArrowRole = "base" | "level" | "offset" | "center" | "frequency" | "bandIndex";

const ARROW_ALIASES: Record<string, ArrowRole> = {
  base: "base",
  b: "base",
  v: "base",
  value: "base",
  level: "level",
  lvl: "level",
  l: "level",
  offset: "offset",
  step: "offset",
  o: "offset",
  d: "offset",
  center: "center",
  mid: "center",
  c: "center",
  frequency: "frequency",
  freq: "frequency",
  hz: "frequency",
  bandIndex: "bandIndex",
  band: "bandIndex",
  index: "bandIndex",
  idx: "bandIndex",
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function buildFunction(expr: string): CompiledFn {
  const body = `"use strict"; return (${expr});`;
  const arrowMatch = /^\s*(?:\(([^()]*)\)|([A-Za-z_$][\w$]*))\s*=>/.exec(expr);
  if (arrowMatch) {
    const rawParams = (arrowMatch[1] ?? arrowMatch[2] ?? "").trim();
    const paramNames = rawParams
      ? rawParams
          .split(",")
          .map((part) => part.trim().replace(/\s*=.*$/, "").replace(/^\.\.\./, ""))
          .filter(Boolean)
      : [];
    const factory = new Function(
      "base",
      "level",
      "offset",
      "center",
      "frequency",
      "bandIndex",
      "clamp",
      "round",
      "lerp",
      "interp",
      body,
    ) as (...args: unknown[]) => unknown;

    return {
      call(base, level, offset, frequency, bandIndex) {
        const center = LEVEL_CENTER;
        const arrow = factory(
          base,
          level,
          offset,
          center,
          frequency,
          bandIndex,
          clamp,
          round,
          lerp,
          interp,
        );
        if (typeof arrow !== "function") throw new Error("表达式不是有效的函数");
        const fallbackArgs = [base, level, offset, center, frequency, bandIndex];
        const args = paramNames.map((name, index) => {
          const role = ARROW_ALIASES[name];
          if (role === "base") return base;
          if (role === "level") return level;
          if (role === "offset") return offset;
          if (role === "center") return center;
          if (role === "frequency") return frequency;
          if (role === "bandIndex") return bandIndex;
          return fallbackArgs[index];
        });
        return (arrow as (...args: unknown[]) => unknown)(...args);
      },
    };
  }

  const evaluator = new Function(
    "base",
    "level",
    "offset",
    "center",
    "frequency",
    "bandIndex",
    "clamp",
    "round",
    "lerp",
    "interp",
    body,
  ) as (...args: unknown[]) => unknown;

  return {
    call(base, level, offset, frequency, bandIndex) {
      return evaluator(
        base,
        level,
        offset,
        LEVEL_CENTER,
        frequency,
        bandIndex,
        clamp,
        round,
        lerp,
        interp,
      );
    },
  };
}

function getCompiledFn(expr: string): CompiledFn {
  const cached = fnCache.get(expr);
  if (cached) {
    if (cached.ok) return cached.fn;
    throw new Error(cached.error);
  }
  try {
    const fn = buildFunction(expr);
    fnCache.set(expr, { ok: true, fn });
    return fn;
  } catch (error) {
    const message = `表达式语法错误：${errorMessage(error)}`;
    fnCache.set(expr, { ok: false, error: message });
    throw new Error(message);
  }
}

export function parseRuleInput(rawInput: string | undefined): ParsedRule {
  const raw = rawInput ?? "";
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "none", raw, text: "" };
  const text = trimmed.startsWith("=") ? trimmed.slice(1).trim() : trimmed;
  if (!text) return { kind: "none", raw, text: "" };

  const numeric = parseStrictNumber(text);
  if (numeric !== null) {
    return { kind: "delta", raw, text, delta: numeric };
  }

  try {
    getCompiledFn(text);
    return { kind: "function", raw, text, expr: text };
  } catch (error) {
    return { kind: "invalid", raw, text, error: errorMessage(error) };
  }
}

function parseTypedBase(kind: FieldKind, normalized: string): unknown {
  switch (kind) {
    case "number":
      return Number(normalized);
    case "vector":
      return normalized.split(",").map((part) => Number(part));
    case "bool":
      return normalized === "true";
    case "text":
      return normalized;
  }
}

function normalizeFunctionResult(field: FieldDef, baseTyped: unknown, result: unknown): string {
  switch (field.kind) {
    case "number": {
      if (typeof result !== "number" || !Number.isFinite(result)) {
        throw new Error("数值字段的函数必须返回有限数值");
      }
      return formatNumber(result);
    }
    case "vector": {
      const baseArr = baseTyped as number[];
      if (typeof result === "number") {
        if (!Number.isFinite(result)) throw new Error("函数返回了无效数值");
        const scalar = formatNumber(result);
        return baseArr.map(() => scalar).join(",");
      }
      if (!Array.isArray(result)) {
        throw new Error(`数组字段的函数必须返回数组（长度 ${baseArr.length}）或数值`);
      }
      if (result.length !== baseArr.length) {
        throw new Error(`函数返回的数组长度应为 ${baseArr.length}，实际为 ${result.length}`);
      }
      return result
        .map((item, index) => {
          if (typeof item !== "number" || !Number.isFinite(item)) {
            throw new Error(`函数返回数组的第 ${index + 1} 项不是有限数值`);
          }
          return formatNumber(item);
        })
        .join(",");
    }
    case "bool": {
      if (typeof result === "boolean") return result ? "true" : "false";
      if (typeof result === "string") {
        const text = result.trim().toLowerCase();
        if (text === "true" || text === "false") return text;
      }
      throw new Error("布尔字段的函数必须返回 true 或 false");
    }
    case "text": {
      if (
        result === null ||
        result === undefined ||
        typeof result === "object" ||
        typeof result === "function"
      ) {
        throw new Error("文本字段的函数必须返回字符串、数值或布尔值");
      }
      return String(result);
    }
  }
}

function evaluateFieldAtLevel(
  field: FieldDef,
  parsed: ParsedRule,
  normalizedBase: string,
  level: number,
): string {
  const offset = level - LEVEL_CENTER;

  if (parsed.kind === "none") return normalizedBase;

  if (parsed.kind === "invalid") {
    throw new Error(parsed.error ?? "规则无效");
  }

  if (parsed.kind === "delta") {
    if (field.kind !== "number" && field.kind !== "vector") {
      throw new Error("数值步进仅适用于数值或数组字段，请改用函数表达式");
    }
    const delta = parsed.delta ?? 0;
    const change = delta * offset;
    if (field.kind === "number") {
      return formatNumber(Number(normalizedBase) + change);
    }
    return normalizedBase
      .split(",")
      .map((part) => formatNumber(Number(part) + change))
      .join(",");
  }

  const expr = parsed.expr ?? parsed.text;
  const fn = getCompiledFn(expr);
  const baseTyped = parseTypedBase(field.kind, normalizedBase);
  const frequency = field.frequency ?? 0;
  const bandIndex = field.bandIndex;
  const result = fn.call(baseTyped, level, offset, frequency, bandIndex);
  return normalizeFunctionResult(field, baseTyped, result);
}

export interface FieldEvaluation {
  field: FieldDef;
  rawBase: string;
  baseValue: string;
  baseError?: string;
  baseWarning?: string;
  parsedRule: ParsedRule;
  ruleError?: string;
  values: Record<number, string>;
  errors: Record<number, string>;
  warnings: Record<number, string>;
  /** Levels whose value comes from an imported / per-level override (no rule set). */
  importedLevels: number[];
  changedAtCenter: boolean;
}

export interface EvaluationResult {
  byField: Record<string, FieldEvaluation>;
  levels: Record<number, { values: Record<string, string>; errors: Record<string, string> }>;
  baseErrors: Record<string, string>;
  ruleErrors: Record<string, string>;
  activeRuleCount: number;
  invalidRuleCount: number;
  centerOverriddenKeys: string[];
  /** Fields whose center-level value differs from base only because of imported data. */
  centerImportedKeys: string[];
}

export function evaluateFields(
  fields: FieldDef[],
  baseValues: Record<string, string>,
  ruleInputs: Record<string, string>,
  levelOverrides: Record<number, Record<string, string>> = {},
): EvaluationResult {
  const byField: Record<string, FieldEvaluation> = {};
  const levels: EvaluationResult["levels"] = {};
  const baseErrors: Record<string, string> = {};
  const ruleErrors: Record<string, string> = {};
  const centerOverriddenKeys: string[] = [];
  const centerImportedKeys: string[] = [];
  let activeRuleCount = 0;
  let invalidRuleCount = 0;

  for (const level of LEVELS) {
    levels[level] = { values: {}, errors: {} };
  }

  for (const field of fields) {
    const rawBase = baseValues[field.key] ?? field.original;
    const baseError = validateBaseValue(field, rawBase) ?? undefined;
    const baseValue = baseError
      ? rawBase.trim() || field.original
      : normalizeBaseValue(field, rawBase);
    const baseWarning = baseError
      ? undefined
      : checkRangeViolation(field, baseValue) ?? undefined;
    const parsedRule = parseRuleInput(ruleInputs[field.key]);

    if (baseError) baseErrors[field.key] = baseError;
    if (parsedRule.kind !== "none") activeRuleCount++;

    const values: Record<number, string> = {};
    const errors: Record<number, string> = {};
    const warnings: Record<number, string> = {};
    const importedLevels: number[] = [];
    let ruleError: string | undefined;

    for (const level of LEVELS) {
      if (baseError) {
        values[level] = baseValue;
        errors[level] = baseError;
        continue;
      }

      // Imported per-level values apply only while no rule is set for the field.
      if (parsedRule.kind === "none") {
        const overrideRaw = levelOverrides[level]?.[field.key];
        if (overrideRaw !== undefined) {
          const normalizedOverride = normalizeFieldValue(field, overrideRaw);
          if (normalizedOverride !== null) {
            values[level] = normalizedOverride;
            importedLevels.push(level);
            const warning = checkRangeViolation(field, normalizedOverride);
            if (warning) warnings[level] = warning;
            continue;
          }
        }
      }

      try {
        values[level] = evaluateFieldAtLevel(field, parsedRule, baseValue, level);
        const warning = checkRangeViolation(field, values[level]);
        if (warning) warnings[level] = warning;
      } catch (error) {
        values[level] = baseValue;
        errors[level] = errorMessage(error);
        if (!ruleError) ruleError = errors[level];
      }
    }

    if (ruleError) {
      ruleErrors[field.key] = ruleError;
      invalidRuleCount++;
    }

    const changedAtCenter = values[LEVEL_CENTER] !== baseValue;
    if (parsedRule.kind === "function" && !ruleError && changedAtCenter) {
      centerOverriddenKeys.push(field.key);
    }
    if (
      parsedRule.kind === "none" &&
      importedLevels.includes(LEVEL_CENTER) &&
      changedAtCenter
    ) {
      centerImportedKeys.push(field.key);
    }

    byField[field.key] = {
      field,
      rawBase,
      baseValue,
      baseError,
      baseWarning,
      parsedRule,
      ruleError,
      values,
      errors,
      warnings,
      importedLevels,
      changedAtCenter,
    };

    for (const level of LEVELS) {
      levels[level].values[field.key] = values[level];
      if (errors[level]) levels[level].errors[field.key] = errors[level];
    }
  }

  return {
    byField,
    levels,
    baseErrors,
    ruleErrors,
    activeRuleCount,
    invalidRuleCount,
    centerOverriddenKeys,
    centerImportedKeys,
  };
}

/* -------------------------------------------------------------------------- */
/*                           Document analyze & build                         */
/* -------------------------------------------------------------------------- */

function versionString(element: XmlElement | null): string {
  if (!element) return "—";
  const major = getAttr(element, "major");
  const minor = getAttr(element, "minor");
  const maintenance = getAttr(element, "maintenance");
  if (major === undefined && minor === undefined && maintenance === undefined) return "—";
  return [major ?? "0", minor ?? "0", maintenance ?? "0"].join(".");
}

function deviceEndpointFor(endpointType: string): string {
  if (endpointType === "speaker") return "internal_speaker";
  if (endpointType === "headphone") return "headphone";
  return "hdmi";
}

export function analyzeDocument(doc: XmlDocument, source = ""): DocumentAnalysis {
  const root = findRootElement(doc);
  if (!root) throw new Error("XML 文档中没有根元素");

  const tuningElements = elementChildren(root, "tuning");
  const allNames = tuningElements.map((element) => getAttr(element, "name") ?? "");
  const nameSet = new Set(allNames);

  const variantNumberOf = (name: string): { base: string; level: number } | null => {
    const match = /^(.+)_(\d+)$/.exec(name);
    if (!match) return null;
    const level = Number(match[2]);
    if (level < LEVEL_START || level > LEVEL_END) return null;
    if (!nameSet.has(match[1])) return null;
    return { base: match[1], level };
  };

  const baseTuningElements = tuningElements.filter((element) => {
    const name = getAttr(element, "name") ?? "";
    return variantNumberOf(name) === null;
  });

  const infos: TuningInfo[] = [];
  const infoMap: Record<string, TuningInfo> = {};

  for (const tuning of baseTuningElements) {
    const name = getAttr(tuning, "name") ?? "";
    if (!name) continue;
    const endpointType = getAttr(tuning, "endpoint_type") ?? "";
    const orientation = getAttr(tuning, "orientation") ?? "";
    const variantInfoList: { level: number; deviceId?: string; element: XmlElement }[] = [];

    for (const other of tuningElements) {
      const otherName = getAttr(other, "name") ?? "";
      const parsed = variantNumberOf(otherName);
      if (!parsed || parsed.base !== name) continue;
      const firstDevice = firstElementChild(other, "device_id");
      variantInfoList.push({
        level: parsed.level,
        deviceId: firstDevice ? getAttr(firstDevice, "id") : undefined,
        element: other,
      });
    }
    variantInfoList.sort((a, b) => a.level - b.level);

    const deviceElements = elementChildren(tuning, "device_id");
    const ownDevice = deviceElements.find((element) => getAttr(element, "id") === name);
    const endpointPort =
      (ownDevice ? getAttr(ownDevice, "endpoint_port") : undefined) ??
      (deviceElements.length > 0
        ? getAttr(deviceElements[deviceElements.length - 1], "endpoint_port")
        : undefined) ??
      deviceEndpointFor(endpointType);

    const fields = collectFields(tuning);
    const groups = buildGroups(fields);
    const attrs: Record<string, string> = {};
    for (const attr of tuning.attrs) attrs[attr.name] = attr.value;

    // Import existing per-level values from the variant tunings so previously
    // edited `_1 … _15` content is shown and preserved instead of overwritten.
    const baseNormalized = new Map<string, string>();
    for (const field of fields) {
      baseNormalized.set(field.key, normalizeFieldValue(field, field.original) ?? field.original.trim());
    }
    const variantValues: Record<number, Record<string, string>> = {};
    const variantMissingFields: Record<number, string[]> = {};
    for (const variant of variantInfoList) {
      const overrides: Record<string, string> = {};
      const missing: string[] = [];
      for (const field of fields) {
        const target = resolveElementPath(variant.element, field.path);
        const raw = target ? getAttr(target, field.attr) : undefined;
        if (raw === undefined) {
          missing.push(field.key);
          continue;
        }
        const normalized = normalizeFieldValue(field, raw);
        if (normalized === null) continue;
        if (normalized !== baseNormalized.get(field.key)) overrides[field.key] = normalized;
      }
      if (Object.keys(overrides).length > 0) variantValues[variant.level] = overrides;
      if (missing.length > 0) variantMissingFields[variant.level] = missing;
    }

    const info: TuningInfo = {
      name,
      displayName: tuningDisplayName(name),
      endpointType,
      endpointTypeLabel: endpointLabel(endpointType),
      orientation,
      orientationLabel: orientationLabel(orientation),
      tunedRate: getAttr(tuning, "tuned_rate") ?? "—",
      outputChannels: getAttr(tuning, "output_channels") ?? "—",
      attrs,
      variantLevels: variantInfoList.map((variant) => variant.level),
      variantValues,
      variantMissingFields,
      fields,
      groups,
      deviceEndpointPort: endpointPort,
      defaultDeviceIdTemplate: inferDeviceIdTemplate({ name, variants: variantInfoList }),
      defaultEnabled: variantInfoList.length > 0,
    };

    infos.push(info);
    infoMap[name] = info;
  }

  return {
    infos,
    infoMap,
    formatVersion: versionString(firstElementChild(root, "format_version")),
    toolVersion: versionString(firstElementChild(root, "tool_version")),
    eol: source ? detectEol(source) : "\n",
    tuningCount: tuningElements.length,
  };
}

export function createInitialDraft(info: TuningInfo): TuningDraft {
  const baseValues: Record<string, string> = {};
  for (const field of info.fields) {
    baseValues[field.key] = field.original;
  }
  const levelOverrides: Record<number, Record<string, string>> = {};
  for (const [levelText, values] of Object.entries(info.variantValues)) {
    levelOverrides[Number(levelText)] = { ...values };
  }
  return {
    baseValues,
    ruleInputs: {},
    levelOverrides,
    enabled: info.defaultEnabled,
    deviceIdTemplate: info.defaultDeviceIdTemplate,
  };
}

export interface ValidationIssue {
  tuning: string;
  fieldKey?: string;
  fieldLabel?: string;
  kind: "base" | "rule" | "template" | "document" | "range";
  message: string;
}

/** Non-blocking warnings for base values / rule results outside documented limits. */
function buildRangeWarnings(
  info: TuningInfo,
  draft: TuningDraft,
  evaluation: EvaluationResult,
): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  for (const field of info.fields) {
    const fieldEval = evaluation.byField[field.key];
    if (!fieldEval || fieldEval.baseError) continue;

    if (fieldEval.baseWarning) {
      out.push({
        tuning: info.name,
        fieldKey: field.key,
        fieldLabel: field.label,
        kind: "range",
        message: `基准值${fieldEval.baseWarning}`,
      });
    }

    if (draft.enabled && fieldEval.parsedRule.kind !== "none" && !fieldEval.ruleError) {
      const offending = LEVELS.filter(
        (level) => Boolean(fieldEval.warnings[level]) && fieldEval.values[level] !== fieldEval.baseValue,
      );
      if (offending.length > 0) {
        const levelText =
          offending.length === 1
            ? `L${offending[0]}`
            : `L${offending[0]} 等 ${offending.length} 级`;
        out.push({
          tuning: info.name,
          fieldKey: field.key,
          fieldLabel: field.label,
          kind: "range",
          message: `规则结果在 ${levelText} ${fieldEval.warnings[offending[0]]}`,
        });
      }
    }
  }
  return out;
}

/**
 * Lightweight validation for the live editor (no XML generation required).
 * `generateDaxDocument` reports the same class of issues when building output.
 */
export function collectDraftIssues(
  info: TuningInfo,
  draft: TuningDraft,
): { errors: ValidationIssue[]; warnings: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const evaluation = evaluateFields(
    info.fields,
    draft.baseValues,
    draft.ruleInputs,
    draft.levelOverrides,
  );

  for (const field of info.fields) {
    const fieldEval = evaluation.byField[field.key];
    if (fieldEval.baseError) {
      errors.push({
        tuning: info.name,
        fieldKey: field.key,
        fieldLabel: field.label,
        kind: "base",
        message: `基准值无效：${fieldEval.baseError}`,
      });
    }
  }

  if (draft.enabled) {
    for (const field of info.fields) {
      const fieldEval = evaluation.byField[field.key];
      if (fieldEval.ruleError) {
        errors.push({
          tuning: info.name,
          fieldKey: field.key,
          fieldLabel: field.label,
          kind: "rule",
          message: `规则无效：${fieldEval.ruleError}`,
        });
      }
    }
    const templateCheck = validateDeviceTemplate(draft.deviceIdTemplate, info.name);
    if (!templateCheck.ok) {
      errors.push({
        tuning: info.name,
        kind: "template",
        message: `设备 ID 模板无效：${templateCheck.error ?? "未知错误"}`,
      });
    }
    if (evaluation.activeRuleCount === 0 && countImportedValues(evaluation) === 0) {
      warnings.push({
        tuning: info.name,
        kind: "rule",
        message: "尚未设置变换规则：生成的 1–15 级内容将与基准完全一致",
      });
    }
    if (evaluation.centerOverriddenKeys.length > 0) {
      warnings.push({
        tuning: info.name,
        kind: "rule",
        message: `函数规则在中心级 L7 覆盖了 ${evaluation.centerOverriddenKeys.length} 个字段，_7 将不再等于基准`,
      });
    }
  } else if (evaluation.activeRuleCount > 0) {
    warnings.push({
      tuning: info.name,
      kind: "rule",
      message: "已设置变换规则，但系列生成未启用：保存时规则不会写入 1–15 级",
    });
  }
  warnings.push(...buildRangeWarnings(info, draft, evaluation));
  return { errors, warnings };
}

/** Total number of per-level values currently coming from imported overrides. */
export function countImportedValues(evaluation: EvaluationResult): number {
  let count = 0;
  for (const fieldEval of Object.values(evaluation.byField)) {
    count += fieldEval.importedLevels.length;
  }
  return count;
}

export interface GenerationStats {
  tuningCount: number;
  baseTunings: number;
  generatedSeries: number;
  generatedTunings: number;
  fieldCount: number;
  activeRuleCount: number;
}

export interface GenerationResult {
  document: XmlDocument | null;
  xml: string;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  stats: GenerationStats;
}

function replaceSeriesInRoot(
  root: XmlElement,
  baseName: string,
  clonesDescending: XmlElement[],
  eol: string,
): void {
  const variantNames = new Set(LEVELS.map((level) => `${baseName}_${level}`));
  const isVariantElement = (node: XmlNode): node is XmlElement =>
    node.type === "element" &&
    node.name === "tuning" &&
    variantNames.has(getAttr(node, "name") ?? "");

  const remove = new Set<number>();
  root.children.forEach((node, index) => {
    if (!isVariantElement(node)) return;
    remove.add(index);
    const previous = index > 0 ? root.children[index - 1] : undefined;
    if (previous && isWhitespaceText(previous)) remove.add(index - 1);
  });

  const filtered = root.children.filter((_, index) => !remove.has(index));
  const baseIndex = filtered.findIndex(
    (node) =>
      node.type === "element" &&
      node.name === "tuning" &&
      getAttr(node, "name") === baseName,
  );
  if (baseIndex === -1) return;

  const insertion: XmlNode[] = [];
  for (const clone of clonesDescending) {
    insertion.push({ type: "text", value: `${eol}  ` }, clone);
  }
  filtered.splice(baseIndex + 1, 0, ...insertion);
  root.children = filtered;
}

function removeElements(parent: XmlElement, targets: Set<XmlElement>): void {
  const next: XmlNode[] = [];
  for (const child of parent.children) {
    if (child.type === "element") {
      if (targets.has(child)) {
        // Also drop the indentation text node preceding the removed element so
        // no blank line is left behind in the generated XML.
        if (next.length > 0 && isWhitespaceText(next[next.length - 1])) next.pop();
        continue;
      }
      removeElements(child, targets);
    }
    next.push(child);
  }
  parent.children = next;
}

function buildSeriesTuning(
  baseElement: XmlElement,
  info: TuningInfo,
  draft: TuningDraft,
  level: number,
  levelValues: Record<string, string>,
  eol: string,
  missingFieldKeys: Set<string> = new Set(),
  ruledKeys: Set<string> = new Set(),
): XmlElement {
  const clone = cloneNode(baseElement);
  setAttr(clone, "name", `${info.name}_${level}`);

  const deviceId: XmlElement = {
    type: "element",
    name: "device_id",
    attrs: [
      { name: "id", value: renderDeviceId(draft.deviceIdTemplate, info.name, level), quote: '"' },
      { name: "endpoint_port", value: info.deviceEndpointPort, quote: '"' },
    ],
    children: [],
    selfClosing: true,
  };

  const otherChildren = elementChildren(clone).filter((child) => child.name !== "device_id");
  const children: XmlNode[] = [{ type: "text", value: `${eol}    ` }, deviceId];
  for (const child of otherChildren) {
    children.push({ type: "text", value: `${eol}    ` }, child);
  }
  children.push({ type: "text", value: `${eol}  ` });
  clone.children = children;

  const emptied = new Set<XmlElement>();
  for (const field of info.fields) {
    const target = resolveElementPath(clone, field.path);
    if (!target) continue;
    setAttr(target, field.attr, levelValues[field.key] ?? field.original);
  }

  // Keep fields that were absent in the imported variant absent unless the
  // user explicitly defined a rule for them.
  if (missingFieldKeys.size > 0) {
    for (const field of info.fields) {
      if (!missingFieldKeys.has(field.key) || ruledKeys.has(field.key)) continue;
      const target = resolveElementPath(clone, field.path);
      if (!target) continue;
      removeAttr(target, field.attr);
      if (target.selfClosing && target.attrs.length === 0) emptied.add(target);
    }
    if (emptied.size > 0) removeElements(clone, emptied);
  }
  return clone;
}

export function generateDaxDocument(
  originalDoc: XmlDocument,
  drafts: Record<string, TuningDraft>,
  infoMap: Record<string, TuningInfo>,
  eol: "\r\n" | "\n" = "\n",
): GenerationResult {
  const doc = cloneDocument(originalDoc);
  const root = findRootElement(doc);
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const stats: GenerationStats = {
    tuningCount: 0,
    baseTunings: 0,
    generatedSeries: 0,
    generatedTunings: 0,
    fieldCount: 0,
    activeRuleCount: 0,
  };

  if (!root) {
    errors.push({ tuning: "", kind: "document", message: "XML 文档中没有根元素" });
    return { document: null, xml: "", errors, warnings, stats };
  }

  for (const info of Object.values(infoMap)) {
    const draft = drafts[info.name];
    if (!draft) continue;
    stats.baseTunings++;
    stats.fieldCount += info.fields.length;

    const evaluation = evaluateFields(
      info.fields,
      draft.baseValues,
      draft.ruleInputs,
      draft.levelOverrides,
    );
    const normalizedBase: Record<string, string> = {};

    for (const field of info.fields) {
      const fieldEval = evaluation.byField[field.key];
      if (fieldEval.baseError) {
        errors.push({
          tuning: info.name,
          fieldKey: field.key,
          fieldLabel: field.label,
          kind: "base",
          message: `基准值无效：${fieldEval.baseError}`,
        });
      }
      normalizedBase[field.key] = fieldEval.baseError
        ? fieldEval.rawBase.trim() || field.original
        : normalizeBaseValue(field, fieldEval.rawBase);
    }

    if (draft.enabled) {
      stats.activeRuleCount += evaluation.activeRuleCount;
      for (const field of info.fields) {
        const fieldEval = evaluation.byField[field.key];
        if (fieldEval.ruleError) {
          errors.push({
            tuning: info.name,
            fieldKey: field.key,
            fieldLabel: field.label,
            kind: "rule",
            message: `规则无效：${fieldEval.ruleError}`,
          });
        }
      }

      const templateCheck = validateDeviceTemplate(draft.deviceIdTemplate, info.name);
      if (!templateCheck.ok) {
        errors.push({
          tuning: info.name,
          kind: "template",
          message: `设备 ID 模板无效：${templateCheck.error ?? "未知错误"}`,
        });
      }

      if (evaluation.activeRuleCount === 0 && countImportedValues(evaluation) === 0) {
        warnings.push({
          tuning: info.name,
          kind: "rule",
          message: "尚未设置变换规则：生成的 1–15 级内容将与基准完全一致",
        });
      }
      if (evaluation.centerOverriddenKeys.length > 0) {
        warnings.push({
          tuning: info.name,
          kind: "rule",
          message: `函数规则在中心级 L7 覆盖了 ${evaluation.centerOverriddenKeys.length} 个字段，_7 将不再等于基准`,
        });
      }
    } else if (evaluation.activeRuleCount > 0) {
      warnings.push({
        tuning: info.name,
        kind: "rule",
        message: "已设置变换规则，但系列生成未启用：保存时规则不会写入 1–15 级",
      });
    }
    warnings.push(...buildRangeWarnings(info, draft, evaluation));

    const baseElement = elementChildren(root, "tuning").find(
      (element) => getAttr(element, "name") === info.name,
    );
    if (!baseElement) {
      errors.push({
        tuning: info.name,
        kind: "document",
        message: `XML 中找不到基准调音 <tuning name="${info.name}">`,
      });
      continue;
    }

    for (const field of info.fields) {
      const target = resolveElementPath(baseElement, field.path);
      if (!target) {
        errors.push({
          tuning: info.name,
          fieldKey: field.key,
          fieldLabel: field.label,
          kind: "document",
          message: `基准调音中找不到字段路径：${field.key}`,
        });
        continue;
      }
      setAttr(target, field.attr, normalizedBase[field.key]);
    }

    if (!draft.enabled) continue;

    const ruledKeys = new Set<string>();
    for (const field of info.fields) {
      if (evaluation.byField[field.key]?.parsedRule.kind !== "none") ruledKeys.add(field.key);
    }

    const clones: XmlElement[] = [];
    for (let level = LEVEL_END; level >= LEVEL_START; level--) {
      const levelValues = evaluation.levels[level]?.values ?? normalizedBase;
      const missing = new Set(info.variantMissingFields[level] ?? []);
      clones.push(
        buildSeriesTuning(baseElement, info, draft, level, levelValues, eol, missing, ruledKeys),
      );
    }
    replaceSeriesInRoot(root, info.name, clones, eol);
    stats.generatedSeries++;
    stats.generatedTunings += LEVELS.length;
  }

  stats.tuningCount = elementChildren(root, "tuning").length;

  // Persist editor-only state (rules, device id template, series switch) as an
  // XML comment so the next import can continue editing with the same rules.
  const editorMeta = buildEditorMeta(drafts, infoMap);
  if (editorMeta) insertEditorMeta(doc, editorMeta, eol);
  else stripEditorMeta(doc);

  // The serialized output is returned even when validation failed so the XML
  // tab can show what happened, while saving remains blocked by `errors`.
  let xml = serializeXml(doc);
  const hasDeclaration = doc.children.some(
    (node) => node.type === "pi" && /^<\?xml\b/i.test(node.raw),
  );
  if (!hasDeclaration) {
    xml = `<?xml version="1.0" encoding="UTF-8"?>${eol}${xml}`;
  }

  if (xml.length > 0) {
    try {
      parseXml(xml);
    } catch (error) {
      errors.push({
        tuning: "",
        kind: "document",
        message: `生成的 XML 未通过校验：${errorMessage(error)}`,
      });
    }
  }

  return { document: doc, xml, errors, warnings, stats };
}

/* -------------------------------------------------------------------------- */
/*                           Batch scope resolution                           */
/* -------------------------------------------------------------------------- */

export interface BatchScopeOption {
  id: string;
  label: string;
  description: string;
}

export const BATCH_SCOPES: BatchScopeOption[] = [
  { id: "all", label: "全部字段", description: "当前基准调音的所有可编辑字段" },
  { id: "numeric", label: "全部数值 / 数组字段", description: "所有可参与数值步进与数值函数的字段" },
  { id: "bool", label: "全部布尔开关", description: "所有 true / false 开关字段" },
  {
    id: "optimizer_all",
    label: "优化频段 · 左+右全部增益",
    description: "audio-optimizer-bands 的 20 个频段 gain_left 与 gain_right（40 个字段）",
  },
  {
    id: "optimizer_gain_left",
    label: "优化频段 · 左声道增益",
    description: "audio-optimizer-bands 的 20 个 gain_left",
  },
  {
    id: "optimizer_gain_right",
    label: "优化频段 · 右声道增益",
    description: "audio-optimizer-bands 的 20 个 gain_right",
  },
  {
    id: "regulator_threshold_low",
    label: "调节器频段 · 低阈值",
    description: "regulator-tuning 的 20 个 threshold_low",
  },
  {
    id: "regulator_threshold_high",
    label: "调节器频段 · 高阈值",
    description: "regulator-tuning 的 20 个 threshold_high",
  },
  {
    id: "bass_gains",
    label: "低音增益相关字段",
    description: "虚拟低音总增益、斜率增益、谐波/混合增益等",
  },
];

export function resolveBatchScope(
  scopeId: string,
  fields: FieldDef[],
  selectedKeys: string[],
): FieldDef[] {
  const selected = new Set(selectedKeys);
  switch (scopeId) {
    case "selected":
      return fields.filter((field) => selected.has(field.key));
    case "all":
      return fields;
    case "numeric":
      return fields.filter((field) => field.kind === "number" || field.kind === "vector");
    case "bool":
      return fields.filter((field) => field.kind === "bool");
    case "optimizer_all":
      return fields.filter(
        (field) =>
          field.group === "optimizer-bands" &&
          (field.attr === "gain_left" || field.attr === "gain_right"),
      );
    case "optimizer_gain_left":
      return fields.filter((field) => field.group === "optimizer-bands" && field.attr === "gain_left");
    case "optimizer_gain_right":
      return fields.filter((field) => field.group === "optimizer-bands" && field.attr === "gain_right");
    case "regulator_threshold_low":
      return fields.filter(
        (field) => field.group === "regulator-bands" && field.attr === "threshold_low",
      );
    case "regulator_threshold_high":
      return fields.filter(
        (field) => field.group === "regulator-bands" && field.attr === "threshold_high",
      );
    case "bass_gains":
      return fields.filter(
        (field) =>
          field.group === "bass" &&
          [
            "virtual-bass-overall-gain",
            "virtual-bass-slope-gain",
            "virtual-bass-harmgains",
            "virtual-bass-hybgains",
            "virtual-bass-rolloff-gain",
            "virtual-bass-blend-linear-gain",
            "virtual-bass-blend-linear-gain-separated",
          ].includes(field.tag),
      );
    default:
      return [];
  }
}

/* -------------------------------------------------------------------------- */
/*                                Rule examples                               */
/* -------------------------------------------------------------------------- */

export interface RuleExample {
  label: string;
  rule: string;
  hint: string;
}

export const RULE_EXAMPLES: RuleExample[] = [
  {
    label: "线性步进",
    rule: "-5",
    hint: "数字表示每一级相对上一级的变化量，L7 等于基准",
  },
  {
    label: "按比例缩放",
    rule: "base * (1 - (level - 7) * 0.04)",
    hint: "函数直接计算每一级的值",
  },
  {
    label: "限幅递减",
    rule: "clamp(base - (level - 7) * 8, -240, 240)",
    hint: "使用 clamp 限制结果范围",
  },
  {
    label: "分段曲线",
    rule: "level < 7 ? base + (7 - level) * 10 : base - (level - 7) * 5",
    hint: "低级别增强、高级别衰减",
  },
  {
    label: "箭头函数",
    rule: "(base, level) => round(base * (1 - (level - 7) * 0.05), 0)",
    hint: "支持 (base, level, offset) => ... 写法",
  },
  {
    label: "向量 · 仅首项变化",
    rule: "base.map((v, i) => i === 0 ? v - (level - 7) * 6 : v)",
    hint: "数组字段的 base 为数组，需返回等长数组",
  },
  {
    label: "开关分段",
    rule: "level <= 5",
    hint: "布尔字段：返回 true / false",
  },
  {
    label: "等响曲线（按频段）",
    rule: "frequency > 0 ? base + (7 - level) * interp(frequency, [[47,20],[141,16],[234,13],[328,10],[469,8],[656,6],[844,4],[1031,0],[3000,0],[3750,1],[4688,2],[5813,3],[7125,4],[9000,5],[11250,6],[13875,5],[19688,3]], true) : base",
    hint: "一条规则适配优化频段全部频率：frequency + interp",
  },
];

/**
 * Helper used by unit tests and UI convenience. Evaluates a single field/rule
 * without building a full draft.
 */
export function previewRuleValue(
  field: FieldDef,
  baseRaw: string,
  ruleInput: string,
  level: number,
): { ok: true; value: string } | { ok: false; error: string } {
  const baseError = validateBaseValue(field, baseRaw);
  if (baseError) return { ok: false, error: baseError };
  const normalized = normalizeBaseValue(field, baseRaw);
  const parsed = parseRuleInput(ruleInput);
  try {
    return { ok: true, value: evaluateFieldAtLevel(field, parsed, normalized, level) };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
