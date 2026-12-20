import type { FieldDef } from "./dax.ts";

/**
 * Units and ranges for DAX tuning values, sourced from the Dolby DAX reverse
 * engineering handbook (杜比dax逆向全集.md).
 *
 * - dB / level values use 1/16 dB steps: physical dB = raw / 16.
 * - Q15 values: 32767 ≈ 1.0.
 * - "limit" bounds come from firmware clamping / documented structure limits;
 *   violations are surfaced as non-blocking warnings (firmware clamps or the
 *   field can be intentionally left for diagnosis).
 * - "recommended" bounds are tuning advice from the handbook.
 */

export interface NumericMeta {
  /** Short unit badge, e.g. dB / Hz / ms / ° / FFT bin / Q15 / 原始值. */
  unit: string;
  /** Raw value divisor for physical display (16 for 1/16 dB, 32767 for Q15). */
  scale?: number;
  /** Decimal places for the converted display value. */
  digits?: number;
  hardMin?: number;
  hardMax?: number;
  hardText?: string;
  recMin?: number;
  recMax?: number;
  recText?: string;
  /** Descriptive constraint that is shown but not numerically validated. */
  constraintText?: string;
  hint?: string;
  /** Component role label used by structured vectors. */
  label?: string;
}

export interface VectorLayout {
  layoutLabel?: string;
  badge?: string;
  summary?: string;
  hint?: string;
  components?: Record<number, Partial<NumericMeta>>;
  modulo?: Partial<NumericMeta>[];
  fromIndex?: { start: number; meta: Partial<NumericMeta> };
}

export interface FieldUnitMeta {
  base: NumericMeta;
  vector?: VectorLayout;
}

export interface FieldDisplayMeta {
  badge: string;
  range: string;
  hint?: string;
  layoutLabel?: string;
  hasVectorDetails: boolean;
}

export interface VectorDetailItem {
  key: string;
  label: string;
  meta: NumericMeta;
  badge: string;
  range: string;
  hint?: string;
}

export interface VectorDetail {
  layoutLabel?: string;
  hint?: string;
  note?: string;
  items: VectorDetailItem[];
}

const db = (extra: Partial<NumericMeta> = {}): NumericMeta => ({
  unit: "dB",
  scale: 16,
  digits: 2,
  ...extra,
});

const physicalSuffixUnits = new Set(["Hz", "ms", "°", "FFT bin"]);

function trimNumber(value: number, digits = 2): string {
  if (Object.is(value, -0) || value === 0) return "0";
  return value.toFixed(digits).replace(/\.?0+$/, "");
}

function formatDbNumber(raw: number): string {
  const value = raw / 16;
  const sign = value > 0 ? "+" : "";
  return `${sign}${trimNumber(value)}`;
}

function formatBounds(min?: number, max?: number): string {
  if (min !== undefined && max !== undefined) return `${min} ~ ${max}`;
  if (min !== undefined) return `≥ ${min}`;
  if (max !== undefined) return `≤ ${max}`;
  return "";
}

function formatBoundPair(meta: NumericMeta, min?: number, max?: number): string {
  const bounds = formatBounds(min, max);
  if (!bounds) return "";
  if (meta.scale === 16) {
    const low = min !== undefined ? formatDbNumber(min) : undefined;
    const high = max !== undefined ? formatDbNumber(max) : undefined;
    if (low !== undefined && high !== undefined) return `${bounds}（${low} ~ ${high} dB）`;
    if (low !== undefined) return `${bounds}（≥ ${low} dB）`;
    if (high !== undefined) return `${bounds}（≤ ${high} dB）`;
  }
  if (meta.unit === "°") return `${bounds}°`;
  if (physicalSuffixUnits.has(meta.unit)) return `${bounds} ${meta.unit}`;
  return bounds;
}

export function hardRangeContent(meta: NumericMeta): string {
  if (meta.hardText) return meta.hardText;
  return formatBoundPair(meta, meta.hardMin, meta.hardMax);
}

export function recommendedRangeContent(meta: NumericMeta): string {
  if (meta.recText) return meta.recText;
  return formatBoundPair(meta, meta.recMin, meta.recMax);
}

export function unitBadge(meta: NumericMeta): string {
  if (meta.scale === 16 && meta.unit === "dB") return "1/16 dB";
  return meta.unit;
}

/** Range text for a single scalar/component meta, e.g. "限幅 ±480（±30 dB）". */
export function rangeText(meta: NumericMeta, perItem = false): string {
  const parts: string[] = [];
  const hard = hardRangeContent(meta);
  if (hard) parts.push(`${perItem ? "每项限幅" : "限幅"} ${hard}`);
  const rec = recommendedRangeContent(meta);
  if (rec) parts.push(`${perItem ? "每项建议" : "建议"} ${rec}`);
  if (meta.constraintText) parts.push(meta.constraintText);
  return parts.join(" · ");
}

/** Convert a raw value into physical units for display, e.g. 50 -> "+3.13 dB". */
export function formatConvertedValue(meta: NumericMeta, raw: number): string | null {
  if (!meta.scale) return null;
  const value = raw / meta.scale;
  if (meta.unit === "dB") {
    const digits = meta.digits ?? 2;
    const fixed = Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value;
    const sign = fixed > 0 ? "+" : "";
    return `${sign}${fixed.toFixed(digits)} dB`;
  }
  if (meta.unit === "Q15") {
    return `≈ ${value.toFixed(meta.digits ?? 3)}`;
  }
  const digits = meta.digits ?? 2;
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)} ${meta.unit}`;
}

export function formatNumberWithUnit(meta: NumericMeta, raw: number): string {
  const converted = formatConvertedValue(meta, raw);
  return converted ? `${raw}（${converted}）` : String(raw);
}

/** Scalar conversion text for base/result cells; returns null for vectors and unitless raw values. */
export function fieldValueConversion(field: FieldDef, normalizedRaw: string): string | null {
  if (field.kind !== "number" || !field.unitMeta) return null;
  const value = Number(normalizedRaw);
  if (!Number.isFinite(value)) return null;
  return formatConvertedValue(field.unitMeta.base, value);
}

export function resolveComponentMeta(
  field: FieldDef,
  index: number,
  _length: number,
): NumericMeta | null {
  const unitMeta = field.unitMeta;
  if (!unitMeta) return null;
  const { base, vector } = unitMeta;
  if (vector) {
    if (vector.modulo && vector.modulo.length > 0) {
      return { ...base, ...vector.modulo[index % vector.modulo.length] };
    }
    if (vector.components && vector.components[index]) {
      return { ...base, ...vector.components[index] };
    }
    if (vector.fromIndex && index >= vector.fromIndex.start) {
      return { ...base, ...vector.fromIndex.meta };
    }
  }
  return base;
}

function hasStructuredVector(layout: VectorLayout | undefined): boolean {
  return Boolean(layout && (layout.modulo?.length || layout.components || layout.fromIndex));
}

export function getFieldDisplayMeta(field: FieldDef): FieldDisplayMeta | null {
  const unitMeta = field.unitMeta;
  if (!unitMeta) return null;
  const base = unitMeta.base;
  const layout = unitMeta.vector;

  if (field.kind === "vector") {
    const count = field.original.split(",").length;
    const structured = hasStructuredVector(layout);
    if (structured) {
      return {
        badge: `${layout?.badge ?? "复合数组"} · ${count} 项`,
        range: layout?.summary ?? "逐项限幅（展开分量说明查看）",
        hint: layout?.hint ?? base.hint,
        layoutLabel: layout?.layoutLabel,
        hasVectorDetails: true,
      };
    }
    const range = rangeText(base, count > 1) || "范围未限定";
    return {
      badge: `${unitBadge(base)} · ${count} 项`,
      range,
      hint: base.hint,
      layoutLabel: layout?.layoutLabel,
      hasVectorDetails: false,
    };
  }

  return {
    badge: unitBadge(base),
    range: rangeText(base) || "范围未限定",
    hint: base.hint,
    hasVectorDetails: false,
  };
}

function detailItem(key: string, label: string, meta: NumericMeta): VectorDetailItem {
  return {
    key,
    label,
    meta,
    badge: unitBadge(meta),
    range: rangeText(meta) || "范围未限定",
    hint: meta.hint,
  };
}

export function getVectorDetails(field: FieldDef): VectorDetail | null {
  if (field.kind !== "vector" || !field.unitMeta?.vector) return null;
  const layout = field.unitMeta.vector;
  const base = field.unitMeta.base;
  const componentBase: NumericMeta = { ...base, hint: undefined };
  const length = field.original.split(",").length;
  if (!hasStructuredVector(layout)) return null;

  const items: VectorDetailItem[] = [];
  let note: string | undefined;

  if (layout.modulo && layout.modulo.length > 0) {
    const size = layout.modulo.length;
    layout.modulo.forEach((override, index) => {
      const meta: NumericMeta = { ...componentBase, ...override };
      const label = `第 ${index + 1} 项${meta.label ? ` · ${meta.label}` : ""}`;
      items.push(detailItem(`m-${index}`, label, meta));
    });
    if (length > size) {
      const groups = Math.floor(length / size);
      note = `共 ${length} 项，每 ${size} 项循环一次（${groups} 组 / 频带）。`;
    }
  } else {
    const components = layout.components ?? {};
    const keys = Object.keys(components)
      .map(Number)
      .filter((key) => Number.isFinite(key))
      .sort((a, b) => a - b);
    let maxDefined = -1;
    for (const key of keys) {
      const meta: NumericMeta = { ...componentBase, ...components[key] };
      const label = `第 ${key + 1} 项${meta.label ? ` · ${meta.label}` : ""}`;
      items.push(detailItem(`c-${key}`, label, meta));
      maxDefined = Math.max(maxDefined, key);
    }
    if (layout.fromIndex) {
      const start = layout.fromIndex.start;
      const tailCount = Math.max(0, length - start);
      const meta: NumericMeta = { ...componentBase, ...layout.fromIndex.meta };
      const label = `第 ${start + 1} 项起（${tailCount} 项）${meta.label ? ` · ${meta.label}` : ""}`;
      items.push(detailItem("tail", label, meta));
      maxDefined = Math.max(maxDefined, length - 1);
    }
    if (length > maxDefined + 1 && !layout.fromIndex) {
      note = `其余 ${length - maxDefined - 1} 项未定义单独规则，按默认单位/范围处理。`;
    }
  }

  return {
    layoutLabel: layout.layoutLabel,
    hint: layout.hint,
    note,
    items,
  };
}

function checkMetaBounds(meta: NumericMeta, value: number, prefix: string): string | null {
  const tooLow = meta.hardMin !== undefined && value < meta.hardMin;
  const tooHigh = meta.hardMax !== undefined && value > meta.hardMax;
  if (!tooLow && !tooHigh) return null;
  const range = hardRangeContent(meta) || formatBounds(meta.hardMin, meta.hardMax);
  return `${prefix}超出限幅 ${range}，当前 ${formatNumberWithUnit(meta, value)}`;
}

/**
 * Checks a normalized scalar/vector value against documented hard limits.
 * Returns a human-readable warning or null. Recommended ranges are not errors.
 */
export function checkRangeViolation(field: FieldDef, normalizedRaw: string): string | null {
  if (!field.unitMeta) return null;
  if (field.kind === "number") {
    const value = Number(normalizedRaw);
    if (!Number.isFinite(value)) return null;
    return checkMetaBounds(field.unitMeta.base, value, "");
  }
  if (field.kind !== "vector") return null;

  const parts = normalizedRaw.split(",");
  for (let index = 0; index < parts.length; index++) {
    const value = Number(parts[index]);
    if (!Number.isFinite(value)) continue;
    const meta = resolveComponentMeta(field, index, parts.length);
    if (!meta) continue;
    const label = `${meta.label ? `（${meta.label}）` : ""}`;
    const warning = checkMetaBounds(meta, value, `第 ${index + 1} 项${label}`);
    if (warning) return warning;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*                              Field metadata map                              */
/* -------------------------------------------------------------------------- */

const GAIN_LR = db({
  hardMin: -480,
  hardMax: 480,
  hint: "左右声道频响增益（÷16 得 dB）；改音色首选，左右可独立微调。",
});

const SUBGAIN_BASE = db({ hardMin: -480, hardMax: 96 });

const SCALAR_META: Record<string, FieldUnitMeta> = {
  "regulator-overdrive": {
    base: { unit: "原始值", hint: "调节器过驱动量；建议保持 0。" },
  },
  "regulator-timbre-preservation": {
    base: { unit: "原始值", recMin: 8, recMax: 16, hint: "音色保持；常用 8~16。" },
  },
  "regulator-distortion-slope": {
    base: { unit: "原始值", recMin: 8, recMax: 24, hint: "失真斜率；影响压缩拐点软硬，常用 8~24。" },
  },
  "regulator-sibilance-suppress-amounts-left": {
    base: db({
      recMin: -512,
      recMax: 0,
      hint: "左声道 6 个齿音频段衰减量；负值越大压得越狠，整体绝对值建议不超过 512（-32 dB）。",
    }),
    vector: { layoutLabel: "6 个齿音频段衰减量（÷16 dB）" },
  },
  "regulator-sibilance-suppress-amounts-right": {
    base: db({
      recMin: -512,
      recMax: 0,
      hint: "右声道 6 个齿音频段衰减量；负值越大压得越狠，整体绝对值建议不超过 512（-32 dB）。",
    }),
    vector: { layoutLabel: "6 个齿音频段衰减量（÷16 dB）" },
  },
  "regulator-sibilance-suppress-amounts-left-surround": {
    base: db({ recMin: -512, recMax: 0, hint: "左环绕声道齿音抑制量（多声道设备使用）。" }),
    vector: { layoutLabel: "6 个齿音频段衰减量（÷16 dB）" },
  },
  "regulator-sibilance-suppress-amounts-right-surround": {
    base: db({ recMin: -512, recMax: 0, hint: "右环绕声道齿音抑制量（多声道设备使用）。" }),
    vector: { layoutLabel: "6 个齿音频段衰减量（÷16 dB）" },
  },
  "regulator-stress-amount": {
    base: {
      unit: "原始值",
      recMin: 64,
      recMax: 256,
      hint: "4 个子带压力权重；单值推荐 64~256，±32 就有明显差别。",
    },
    vector: { layoutLabel: "4 个子带压力权重" },
  },

  "bass-enhancer-boost": {
    base: db({
      recMax: 96,
      hint: "低音提升量；外放建议 ≤ 96（+6 dB），避免与虚拟低音叠加过多。",
    }),
  },
  "bass-enhancer-cutoff-frequency": {
    base: { unit: "Hz", recMin: 80, recMax: 120, hint: "增强上限频率；外放 80~120 Hz 更有体感。" },
  },
  "bass-enhancer-width": {
    base: { unit: "原始值", recMin: 8, recMax: 32, hint: "过渡宽度；越大越平缓，常用 8~32。" },
  },
  "bass-extraction-cutoff-frequency": {
    base: { unit: "Hz", hint: "提取上限频率；与 virtual-bass-src-freqs 配合使用。" },
  },
  "bass-mbdrc-tuning": {
    base: db({ hint: "8 频带 × 10 字段，共 80 个值；按值序号每 10 项为一组。" }),
    vector: {
      badge: "8 频带 × 10 字段",
      layoutLabel: "8 频带 × 10 字段（值[10×b + f]）",
      hint: "第 1 项为 0 时整组忽略；第 2 ≤ 第 4 ≤ 第 5 ≤ 第 6 项须单调非降；第 8、9 项为时间常数（ms）。",
      modulo: [
        {
          label: "使能",
          unit: "标志",
          scale: undefined,
          digits: undefined,
          hardMin: 0,
          hardMax: 1,
          hardText: "0 / 1（0 = 整组忽略）",
          hint: "0 = 整组数值被忽略。",
        },
        {
          label: "第 1 段起始电平",
          hardMin: -2080,
          hardMax: 0,
          hint: "电平（÷16 dB）；常见 -1600（-100 dB）。",
        },
        {
          label: "第 1 段输出变化量",
          hardMin: -2080,
          hardMax: 480,
          hint: "带符号电平 / 增益（÷16 dB）；常见 0。",
        },
        {
          label: "第 1 段终点电平",
          hardMin: -2080,
          hardMax: 0,
          hint: "电平（÷16 dB）；常见 -1120（-70 dB）。",
        },
        {
          label: "第 2 段起始电平",
          hardMin: -2080,
          hardMax: 0,
          hint: "电平（÷16 dB）；常见 -400 / -240 / -224 / -720。",
        },
        {
          label: "第 2 段终点电平",
          hardMin: -2080,
          hardMax: 0,
          hint: "电平（÷16 dB）；常见 -240 / -192 / -224 / -640。",
        },
        {
          label: "第 2 段输出变化量",
          hardMin: -2080,
          hardMax: 480,
          hint: "带符号电平 / 增益（÷16 dB）；常见 0 或 -64（-4 dB）。",
        },
        {
          label: "时间常数 1",
          unit: "ms",
          scale: undefined,
          digits: undefined,
          hardMin: 1,
          hardMax: 1000,
          hint: "毫秒级时间常数；典型 1~60。",
        },
        {
          label: "时间常数 2",
          unit: "ms",
          scale: undefined,
          digits: undefined,
          hardMin: 1,
          hardMax: 1000,
          hint: "毫秒级时间常数；典型 1~60。",
        },
        {
          label: "高电平段增益",
          hardMin: -2080,
          hardMax: 480,
          hint: "带符号电平 / 增益（÷16 dB）；常见 0 / 24 / 32 / 48，高电平段加大易破音。",
        },
      ],
    },
  },

  "virtual-bass-mode": {
    base: { unit: "模式", hint: "虚拟低音算法模式（不同谐波生成策略）；不建议修改。" },
  },
  "virtual-bass-overall-gain": {
    base: db({ recMin: 16, recMax: 32, hint: "整体增益；想整体加强可给 16~32（+1 ~ +2 dB）。" }),
  },
  "virtual-bass-slope-gain": {
    base: db({ hint: "斜率增益；通常保持 0。" }),
  },
  "virtual-bass-rolloff-gain": {
    base: db({ recMin: -64, recMax: 0, hint: "滚降增益；越负高频方向衰减越快（可试 -48、-64）。" }),
  },
  "virtual-bass-blend-linear-gain": {
    base: db({ hint: "线性混合增益；越负越依赖合成谐波。" }),
  },
  "virtual-bass-blend-linear-gain-separated": {
    base: db({ hint: "左右声道分离的线性混合增益（÷16 dB）。" }),
    vector: { layoutLabel: "2 声道线性混合增益（÷16 dB）" },
  },
  "virtual-bass-mix-freqs": {
    base: { unit: "Hz", hint: "谐波混回主信号的频段（低/高）；更有体感可把 low 调低。" },
  },
  "virtual-bass-src-freqs": {
    base: { unit: "Hz", hint: "参与生成谐波的源频段（低/高）；低频调参第一站，可试 high 160→200。" },
  },
  "virtual-bass-harmgains": {
    base: db({
      hardMin: -2080,
      hardMax: 480,
      hint: "谐波增益组；逐项限幅 -130 ~ +30 dB，避免把 -2080（关闭）抄到外放档或反过来。",
    }),
    vector: { layoutLabel: "谐波增益组（÷16 dB）" },
  },
  "virtual-bass-hybgains": {
    base: db({
      hardMin: -480,
      hardMax: 480,
      hint: "混合增益组；逐项限幅 ±480（±30 dB），与 harmgains 限幅不同，不要混用。",
    }),
    vector: { layoutLabel: "混合增益组（÷16 dB）" },
  },
  "virtual-bass-mix-frequency": {
    base: { unit: "Hz", hint: "内部分频点（2 值）；一般保持原值。" },
    vector: { layoutLabel: "2 个内部分频点（Hz）" },
  },
  "virtual-bass-compressor-tuning": {
    base: { unit: "原始值", hint: "虚拟低音压缩器（7 值）；逐项约束见分量说明，各项物理量含义尚未完全确定。" },
    vector: {
      badge: "虚拟低音压缩器",
      layoutLabel: "7 值虚拟低音压缩器参数",
      hint: "第 1 项 ≥ 1 为使能（0 为关闭）；第 2~6 项有文档限幅，第 7 项物理量未确定。",
      components: {
        0: {
          label: "使能标志",
          unit: "标志",
          constraintText: "使能标志：≥ 1 为使能（0 = 关闭）",
        },
        1: { hardMin: -384, hardMax: 384 },
        2: { hardMin: -1600, hardMax: 0 },
        3: { hardMin: 16, hardMax: 128 },
        4: { hardMin: undefined, hardMax: 192 },
        5: { hardMin: undefined, hardMax: 1000 },
        6: { constraintText: "文档未给出限幅" },
      },
    },
  },

  "complex-equalizer-tuning-left": {
    base: {
      unit: "Q15",
      scale: 32767,
      digits: 3,
      hint: "左声道系数块（部分设备 155 项，示例为 180 项）；0 与 32767 交替为旁通占位。系数语义未知，不建议手改，不要随意开启 complex-equalizer-enable。",
    },
    vector: { layoutLabel: "每声道一整块 Q15 系数" },
  },
  "complex-equalizer-tuning-right": {
    base: {
      unit: "Q15",
      scale: 32767,
      digits: 3,
      hint: "右声道系数块（部分设备 155 项，示例为 180 项）；0 与 32767 交替为旁通占位。系数语义未知，不建议手改，不要随意开启 complex-equalizer-enable。",
    },
    vector: { layoutLabel: "每声道一整块 Q15 系数" },
  },
  "complex-equalizer-tuning-left-surround": {
    base: {
      unit: "Q15",
      scale: 32767,
      digits: 3,
      hint: "左环绕声道系数块（多声道设备使用）；语义未知，不建议手改。",
    },
    vector: { layoutLabel: "每声道一整块 Q15 系数" },
  },
  "complex-equalizer-tuning-right-surround": {
    base: {
      unit: "Q15",
      scale: 32767,
      digits: 3,
      hint: "右环绕声道系数块（多声道设备使用）；语义未知，不建议手改。",
    },
    vector: { layoutLabel: "每声道一整块 Q15 系数" },
  },

  "height-filter-mode": {
    base: {
      unit: "模式",
      hardMin: 0,
      hardMax: 1,
      hardText: "0 / 1",
      hint: "高度滤波模式：观影可试 1，听音乐建议 0。",
    },
  },
  "speaker-virtualizer-mode": {
    base: {
      unit: "模式",
      hardMin: 0,
      hardMax: 2,
      hardText: "0 / 1 / 2",
      hint: "外放声场算法档位，0 / 1 / 2 都可试。",
    },
  },
  "advanced-speaker-virtualizer-start-bin": {
    base: { unit: "FFT bin", hint: "虚拟化起始 FFT bin（与 speaker_virtualizer_start_band 是不同参数）。" },
  },
  "advanced-speaker-virtualizer-rendering-config": {
    base: { unit: "混合", hint: "不建议手改；调整声场优先用 virtualizer-*-speaker-angle。" },
    vector: {
      badge: "渲染配置",
      layoutLabel: "8 值渲染配置：整数 + Q15 角度 + 枚举标志",
      hint: "第 2~4 项为 Q15 角度（第 2 项 ≈ 90°），第 5~8 项为 0~3 的枚举 / 标志，逐位含义未完全确定；不建议手改。",
      components: {
        0: { label: "起始参数", unit: "整数" },
        1: { label: "≈ 90°", unit: "Q15", scale: 32767, digits: 3 },
        2: { label: "角度", unit: "Q15", scale: 32767, digits: 3 },
        3: { label: "角度", unit: "Q15", scale: 32767, digits: 3 },
        4: { label: "枚举 / 标志", unit: "枚举", hardMin: 0, hardMax: 3 },
        5: { label: "枚举 / 标志", unit: "枚举", hardMin: 0, hardMax: 3 },
        6: { label: "枚举 / 标志", unit: "枚举", hardMin: 0, hardMax: 3 },
        7: { label: "枚举 / 标志", unit: "枚举", hardMin: 0, hardMax: 3 },
      },
    },
  },
  "advanced-headphone-virtualizer-rendering-config": {
    base: { unit: "混合", hint: "8 值耳机虚拟化渲染配置；读法同扬声器渲染配置，不建议手改。" },
    vector: {
      badge: "渲染配置",
      layoutLabel: "8 值渲染配置：整数 + Q15 角度 + 枚举标志",
      hint: "第 2~4 项为 Q15 角度，第 5~8 项为 0~3 的枚举 / 标志；不同文件取值不通用，改动前请备份。",
      components: {
        0: { label: "起始参数", unit: "整数" },
        1: { label: "≈ 90°", unit: "Q15", scale: 32767, digits: 3 },
        2: { label: "角度", unit: "Q15", scale: 32767, digits: 3 },
        3: { label: "角度", unit: "Q15", scale: 32767, digits: 3 },
        4: { label: "枚举 / 标志", unit: "枚举", hardMin: 0, hardMax: 3 },
        5: { label: "枚举 / 标志", unit: "枚举", hardMin: 0, hardMax: 3 },
        6: { label: "枚举 / 标志", unit: "枚举", hardMin: 0, hardMax: 3 },
        7: { label: "枚举 / 标志", unit: "枚举", hardMin: 0, hardMax: 3 },
      },
    },
  },
  "virtualizer-front-speaker-angle": {
    base: { unit: "°", recMin: 10, recMax: 30, hint: "虚拟前置扬声器角度（度）；越大前方声场越宽，常用 10~30。" },
  },
  "virtualizer-height-speaker-angle": {
    base: { unit: "°", recMin: 10, recMax: 30, hint: "虚拟高度扬声器角度（度）；越大头顶声场越明显，常用 10~30。" },
  },
  "virtualizer-surround-speaker-angle": {
    base: { unit: "°", recMin: 10, recMax: 30, hint: "虚拟环绕扬声器角度（度）；越大侧后方向感越强，常用 10~30。" },
  },
  "virtualizer-rear-surround-speaker-angle": {
    base: { unit: "°", recMin: 10, recMax: 30, hint: "虚拟后环绕扬声器角度（度）。" },
  },
  "virtualizer-rear-height-speaker-angle": {
    base: { unit: "°", recMin: 10, recMax: 30, hint: "虚拟后高度扬声器角度（度）。" },
  },
  "volume-modeler-calibration": {
    base: db({ hint: "音量建模校准（÷16 dB）；仅开启建模时有意义。" }),
  },

  "high-pass-filter-cutoff-frequency-index": {
    base: { unit: "索引", hint: "高通截止频率索引。" },
  },
  "dynamic-speaker-optimization-amount": {
    base: { unit: "原始值", hint: "动态扬声器优化量（逆向文档未给出限幅）。" },
  },
  "dynamic-speaker-optimization-speaker-interval": {
    base: { unit: "原始值", hint: "动态扬声器优化间隔（逆向文档未给出单位与限幅）。" },
  },
};

const ATTR_META: Record<string, Record<string, FieldUnitMeta>> = {
  band_optimizer: {
    gain_left: { base: GAIN_LR },
    gain_right: { base: GAIN_LR },
    gain_left_surround: { base: db({ hardMin: -480, hardMax: 480, hint: "左环绕声道频响增益（多声道设备使用）。" }) },
    gain_right_surround: { base: db({ hardMin: -480, hardMax: 480, hint: "右环绕声道频响增益（多声道设备使用）。" }) },
  },
  band_regulator: {
    threshold_low: {
      base: db({ hint: "下阈值（÷16 dB）：低于此电平不处理；抬高会让更多时候被处理。" }),
    },
    threshold_high: {
      base: db({ hint: "上阈值（÷16 dB）：高于此电平开始强力压制；往 0 方向抬可让低频更敢冲。" }),
    },
  },
  "virtual-bass-subgains": {
    harmonic_2: { base: db({ ...SUBGAIN_BASE, hint: "二次谐波增益；想更闷、更厚可抬。" }) },
    harmonic_3: { base: db({ ...SUBGAIN_BASE, hint: "三次谐波增益；想更清晰、更有形体可抬。" }) },
    harmonic_4: { base: db({ ...SUBGAIN_BASE, hint: "四次谐波增益；一般保持很低。" }) },
  },
  "virtual-bass-mix-freqs": {
    frequency_low: { base: { unit: "Hz", label: "低频", hint: "混音频段低端（Hz）。" } },
    frequency_high: { base: { unit: "Hz", label: "高频", hint: "混音频段高端（Hz）。" } },
  },
  "virtual-bass-src-freqs": {
    frequency_low: { base: { unit: "Hz", label: "低频", hint: "谐波生成源频段低端（Hz）。" } },
    frequency_high: { base: { unit: "Hz", label: "高频", hint: "谐波生成源频段高端（Hz）；可试 160→200。" } },
  },
  element: {
    value: {
      base: {
        unit: "Q15",
        scale: 32767,
        digits: 3,
      },
      vector: {
        badge: "混音矩阵系数",
        summary: "格式与单位见分量说明",
        layoutLabel: "起始通道 + 系数个数 + n 个 Q15 系数",
        hint: "每行 = 起始输出通道, 系数个数 n, c0 … c(n-1)。系数为 Q15（32767≈1.0）；未出现的通道保持默认。只有需要改变声道映射时才动，且必须同步修改系数个数。",
        components: {
          0: { label: "起始输出通道", unit: "通道", scale: undefined, digits: undefined },
          1: { label: "系数个数 n", unit: "个", scale: undefined, digits: undefined },
        },
        fromIndex: { start: 2, meta: { label: "Q15 系数" } },
      },
    },
  },
};

export function getFieldUnitMeta(tag: string, attr: string): FieldUnitMeta | undefined {
  const byAttr = ATTR_META[tag];
  if (byAttr && byAttr[attr]) return byAttr[attr];
  return SCALAR_META[tag];
}
