<script setup lang="ts">
import { computed, ref, watch, type CSSProperties } from "vue";
import type { EvaluationResult, FieldDef, TuningInfo } from "../core/dax";
import { LEVELS, LEVEL_CENTER, LEVEL_END, LEVEL_START } from "../core/dax";
import {
  CHART_FREQ_MAX,
  CHART_FREQ_MIN,
  buildDbDomain,
  buildFrequencyTicks,
  formatDbValue,
  formatFrequencyTick,
  isMajorFrequencyTick,
  logFrequencyPosition,
} from "../core/chart";
import Icon from "./Icon.vue";

type Channel = "left" | "right";
type ChannelMode = "both" | Channel;

interface BandSource {
  rowKey: string;
  frequency: number;
  left?: FieldDef;
  right?: FieldDef;
}

interface CurvePoint {
  index: number;
  frequency: number;
  db: number;
  raw: string;
  x: number;
  y: number;
}

interface LevelSeries {
  level: number;
  color: string;
  left: { index: number; frequency: number; db: number; raw: string }[];
  right: { index: number; frequency: number; db: number; raw: string }[];
}

interface ChartCurve {
  key: string;
  level: number;
  channel: Channel;
  color: string;
  d: string;
  points: CurvePoint[];
  highlighted: boolean;
  hovered: boolean;
  opacity: number;
  width: number;
  dash?: string;
}

interface TooltipRow {
  key: string;
  level: number;
  channel: Channel;
  color: string;
  db: number | null;
  raw: string;
  current: boolean;
}

interface ChannelStat {
  channel: Channel;
  max: { db: number; frequency: number };
  min: { db: number; frequency: number };
}

const props = defineProps<{
  info: TuningInfo;
  evaluation: EvaluationResult;
  previewLevel: number;
}>();

const emit = defineEmits<{
  (event: "select-level", level: number): void;
}>();

/* Chart geometry (viewBox coordinates). */
const VIEW_W = 920;
const VIEW_H = 410;
const MARGIN = { top: 24, right: 24, bottom: 44, left: 58 };
const PLOT_W = VIEW_W - MARGIN.left - MARGIN.right;
const PLOT_H = VIEW_H - MARGIN.top - MARGIN.bottom;
const F_MIN = CHART_FREQ_MIN;
const F_MAX = CHART_FREQ_MAX;
const ALL_FREQ_TICKS = buildFrequencyTicks(F_MIN, F_MAX);

const LEVEL_COLORS = [
  "#6ea8ff",
  "#5cc3ff",
  "#55d0e8",
  "#58dfc7",
  "#65e3a6",
  "#a8e47c",
  "#f5b85c",
  "#ff9f5f",
  "#ff8a6b",
  "#ff7f96",
  "#f184c9",
  "#dd8fee",
  "#c499ff",
  "#ad9cff",
  "#9c95ff",
];

const channelMode = ref<ChannelMode>("both");
const hoveredLevel = ref<number | null>(null);
const hoveredIndex = ref<number | null>(null);
const tooltipX = ref(0);
const chartWidth = ref(0);
const svgRef = ref<SVGSVGElement | null>(null);

const CHANNEL_OPTIONS: { id: ChannelMode; label: string }[] = [
  { id: "both", label: "左 + 右" },
  { id: "left", label: "左声道" },
  { id: "right", label: "右声道" },
];

function levelColor(level: number): string {
  return LEVEL_COLORS[level - 1] ?? LEVEL_COLORS[0];
}

function channelLabel(channel: Channel): string {
  return channel === "left" ? "左声道" : "右声道";
}

const bands = computed<BandSource[]>(() => {
  const group = props.info.groups.find((item) => item.id === "optimizer-bands");
  if (!group) return [];
  const out: BandSource[] = [];
  for (const row of group.bandRows) {
    const frequency = Number(row.frequency);
    if (!Number.isFinite(frequency) || frequency <= 0) continue;
    out.push({
      rowKey: row.rowKey,
      frequency,
      left: row.fields.gain_left,
      right: row.fields.gain_right,
    });
  }
  return out.sort((a, b) => a.frequency - b.frequency);
});

function rawAt(field: FieldDef | undefined, level: number): string {
  if (!field) return "";
  return props.evaluation.byField[field.key]?.values[level] ?? field.original;
}

function dbAt(field: FieldDef | undefined, level: number): number | null {
  if (!field) return null;
  const value = Number(rawAt(field, level));
  return Number.isFinite(value) ? value / 16 : null;
}

const series = computed<LevelSeries[]>(() =>
  LEVELS.map((level) => {
    const left: LevelSeries["left"] = [];
    const right: LevelSeries["right"] = [];
    bands.value.forEach((band, index) => {
      const leftDb = dbAt(band.left, level);
      if (leftDb !== null) {
        left.push({ index, frequency: band.frequency, db: leftDb, raw: rawAt(band.left, level) });
      }
      const rightDb = dbAt(band.right, level);
      if (rightDb !== null) {
        right.push({ index, frequency: band.frequency, db: rightDb, raw: rawAt(band.right, level) });
      }
    });
    return { level, color: levelColor(level), left, right };
  }),
);

const domain = computed(() => {
  const values: number[] = [];
  for (const item of series.value) {
    for (const point of item.left) values.push(point.db);
    for (const point of item.right) values.push(point.db);
  }
  return buildDbDomain(values);
});

function xForFrequency(frequency: number): number {
  return MARGIN.left + logFrequencyPosition(frequency, F_MIN, F_MAX) * PLOT_W;
}

function yForDb(db: number): number {
  const { min, max } = domain.value;
  return MARGIN.top + ((max - db) / (max - min)) * PLOT_H;
}

function formatDbTick(value: number): string {
  const text = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return value > 0 ? `+${text}` : text;
}

const formatDb = formatDbValue;

const xTicks = computed(() =>
  ALL_FREQ_TICKS.filter(isMajorFrequencyTick).map((frequency) => ({
    frequency,
    x: xForFrequency(frequency),
    label: formatFrequencyTick(frequency),
  })),
);

const xMinorTicks = computed(() =>
  ALL_FREQ_TICKS.filter((frequency) => !isMajorFrequencyTick(frequency)).map((frequency) => ({
    frequency,
    x: xForFrequency(frequency),
  })),
);

const yTicks = computed(() =>
  domain.value.ticks.map((value) => ({
    value,
    y: yForDb(value),
    label: formatDbTick(value),
  })),
);

const allCurves = computed<ChartCurve[]>(() => {
  const mode = channelMode.value;
  const result: ChartCurve[] = [];
  for (const item of series.value) {
    const isCurrent = item.level === props.previewLevel;
    const isHoveredLegend = hoveredLevel.value === item.level && !isCurrent;
    const channels: Channel[] = mode === "both" ? ["left", "right"] : [mode];

    for (const channel of channels) {
      const source = channel === "left" ? item.left : item.right;
      if (source.length === 0) continue;
      const points: CurvePoint[] = source.map((point) => ({
        ...point,
        x: xForFrequency(point.frequency),
        y: yForDb(point.db),
      }));
      const d = points
        .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
        .join(" ");

      const baseWidth = isCurrent ? 2.8 : isHoveredLegend ? 2.0 : 1.15;
      const opacity = isCurrent ? 1 : isHoveredLegend ? 0.78 : mode === "both" ? 0.17 : 0.22;
      // In both-channel mode, right channel is dashed to tell the two curves apart.
      const dash =
        channel === "right" && mode === "both" ? (isCurrent ? "6 4" : "4 4") : undefined;

      result.push({
        key: `${item.level}-${channel}`,
        level: item.level,
        channel,
        color: item.color,
        d,
        points,
        highlighted: isCurrent,
        hovered: isHoveredLegend,
        opacity,
        width: channel === "right" && isCurrent ? baseWidth - 0.4 : baseWidth,
        dash,
      });
    }
  }
  return result;
});

const dimCurves = computed(() =>
  allCurves.value
    .filter((curve) => !curve.highlighted)
    .sort((a, b) => Number(a.hovered) - Number(b.hovered)),
);

const currentCurves = computed(() => allCurves.value.filter((curve) => curve.highlighted));

const hoveredBand = computed<BandSource | null>(() => {
  if (hoveredIndex.value === null) return null;
  return bands.value[hoveredIndex.value] ?? null;
});

const hoveredX = computed<number | null>(() => {
  return hoveredBand.value ? xForFrequency(hoveredBand.value.frequency) : null;
});

const hoveredDots = computed(() => {
  if (hoveredIndex.value === null) return [];
  const dots: { key: string; x: number; y: number; color: string }[] = [];
  for (const curve of currentCurves.value) {
    const point = curve.points.find((item) => item.index === hoveredIndex.value);
    if (point) dots.push({ key: curve.key, x: point.x, y: point.y, color: curve.color });
  }
  return dots;
});

const tooltipData = computed(() => {
  const band = hoveredBand.value;
  if (!band || hoveredIndex.value === null) return null;
  const index = hoveredIndex.value;
  const mode = channelMode.value;
  const channels: Channel[] = mode === "both" ? ["left", "right"] : [mode];
  const levels = [props.previewLevel];
  if (hoveredLevel.value !== null && hoveredLevel.value !== props.previewLevel) {
    levels.push(hoveredLevel.value);
  }

  const rows: TooltipRow[] = [];
  for (const level of levels) {
    for (const channel of channels) {
      const field = channel === "left" ? band.left : band.right;
      rows.push({
        key: `${level}-${channel}`,
        level,
        channel,
        color: levelColor(level),
        db: dbAt(field, level),
        raw: rawAt(field, level),
        current: level === props.previewLevel,
      });
    }
  }

  let allMin: number | null = null;
  let allMax: number | null = null;
  for (const item of series.value) {
    for (const channel of channels) {
      const point = item[channel].find((entry) => entry.index === index);
      if (!point) continue;
      allMin = allMin === null ? point.db : Math.min(allMin, point.db);
      allMax = allMax === null ? point.db : Math.max(allMax, point.db);
    }
  }

  return { frequency: band.frequency, index, rows, allMin, allMax };
});

const tooltipStyle = computed<CSSProperties>(() => {
  if (!tooltipData.value) return { left: "0px", top: "0px" };
  const width = chartWidth.value || 800;
  const x = tooltipX.value;
  if (x < 150) return { left: `${x + 14}px`, top: "14px" };
  if (x > width - 150) return { left: `${x - 14}px`, top: "14px", transform: "translateX(-100%)" };
  return { left: `${x}px`, top: "14px", transform: "translateX(-50%)" };
});

const currentStats = computed<ChannelStat[]>(() => {
  const item = series.value.find((entry) => entry.level === props.previewLevel);
  if (!item) return [];
  const mode = channelMode.value;
  const channels: Channel[] = mode === "both" ? ["left", "right"] : [mode];
  const stats: ChannelStat[] = [];
  for (const channel of channels) {
    const points = item[channel];
    if (points.length === 0) continue;
    let max = points[0];
    let min = points[0];
    for (const point of points) {
      if (point.db > max.db) max = point;
      if (point.db < min.db) min = point;
    }
    stats.push({
      channel,
      max: { db: max.db, frequency: max.frequency },
      min: { db: min.db, frequency: min.frequency },
    });
  }
  return stats;
});

const bandErrorCount = computed(() => {
  let count = 0;
  for (const band of bands.value) {
    for (const field of [band.left, band.right]) {
      if (!field) continue;
      const fieldEval = props.evaluation.byField[field.key];
      if (!fieldEval) continue;
      for (const level of LEVELS) {
        if (fieldEval.errors[level]) count++;
      }
    }
  }
  return count;
});

function onPointerMove(event: PointerEvent): void {
  const svg = svgRef.value;
  if (!svg || bands.value.length === 0) return;
  const rect = svg.getBoundingClientRect();
  if (rect.width === 0) return;
  const viewX = ((event.clientX - rect.left) / rect.width) * VIEW_W;
  let nearest = 0;
  let bestDistance = Infinity;
  bands.value.forEach((band, index) => {
    const distance = Math.abs(xForFrequency(band.frequency) - viewX);
    if (distance < bestDistance) {
      bestDistance = distance;
      nearest = index;
    }
  });
  hoveredIndex.value = nearest;
  chartWidth.value = rect.width;
  tooltipX.value = (xForFrequency(bands.value[nearest].frequency) / VIEW_W) * rect.width;
}

function onPointerLeave(): void {
  hoveredIndex.value = null;
}

watch(
  () => props.info.name,
  () => {
    hoveredLevel.value = null;
    hoveredIndex.value = null;
  },
);
</script>

<template>
  <div class="frequency-chart">
    <div v-if="bands.length === 0" class="chart-empty">
      <span class="empty-icon"><Icon name="wave" :size="24" /></span>
      <strong>当前调音没有 audio-optimizer-bands 数据</strong>
      <p>频率曲线需要 audio-optimizer-bands 容器下的 band_optimizer 频段增益字段（gain_left / gain_right）。</p>
    </div>

    <template v-else>
      <div class="chart-toolbar">
        <div class="chart-title">
          <span class="chart-icon"><Icon name="wave" :size="19" /></span>
          <div>
            <h2>audio-optimizer-bands 频率响应</h2>
            <p>
              {{ bands.length }} 个固定频段 · 对数频率轴（{{ F_MIN }} Hz – {{ F_MAX / 1000 }} kHz）· 纵轴为增益（dB，原始值 ÷ 16）·
              全部 {{ LEVELS.length }} 级（L{{ LEVEL_START }}–L{{ LEVEL_END }}）
            </p>
          </div>
        </div>
        <div class="channel-switch" role="group" aria-label="显示声道">
          <button
            v-for="option in CHANNEL_OPTIONS"
            :key="option.id"
            type="button"
            class="channel-button"
            :class="{ active: channelMode === option.id }"
            :aria-pressed="channelMode === option.id"
            @click="channelMode = option.id"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <div class="chart-card">
        <div class="chart-card-head">
          <div class="legend-levels">
            <span class="legend-caption">级别曲线</span>
            <div class="level-chips" role="group" aria-label="高亮级别">
              <button
                v-for="level in LEVELS"
                :key="level"
                type="button"
                class="level-chip"
                :class="{
                  active: previewLevel === level,
                  center: level === LEVEL_CENTER,
                  hovered: hoveredLevel === level && previewLevel !== level,
                }"
                :style="{ '--lv-color': levelColor(level) }"
                :title="
                  level === LEVEL_CENTER
                    ? `L${level}（中心级）· 点击高亮该级别曲线`
                    : `L${level} · 点击高亮该级别曲线`
                "
                @click="emit('select-level', level)"
                @mouseenter="hoveredLevel = level"
                @mouseleave="hoveredLevel = null"
                @focus="hoveredLevel = level"
                @blur="hoveredLevel = null"
              >
                <span class="chip-swatch"></span>
                <span>L{{ level }}</span>
                <em v-if="level === LEVEL_CENTER">中</em>
              </button>
            </div>
          </div>
        </div>

        <div class="chart-plot-wrap">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            ref="svgRef"
            class="chart-svg"
            :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
            role="img"
            :aria-label="`audio-optimizer-bands 频率响应曲线，显示全部级别，当前高亮 L${previewLevel}`"
            @pointermove="onPointerMove"
            @pointerleave="onPointerLeave"
          >
            <!-- Plot background -->
            <rect
              :x="MARGIN.left"
              :y="MARGIN.top"
              :width="PLOT_W"
              :height="PLOT_H"
              rx="8"
              class="plot-bg"
            />

            <!-- Horizontal grid + dB labels -->
            <g v-for="tick in yTicks" :key="`y-${tick.value}`">
              <line
                :x1="MARGIN.left"
                :x2="MARGIN.left + PLOT_W"
                :y1="tick.y"
                :y2="tick.y"
                class="grid-h"
                :class="{ zero: tick.value === 0 }"
              />
              <text
                :x="MARGIN.left - 9"
                :y="tick.y + 3.5"
                text-anchor="end"
                class="axis-label y-label"
                :class="{ zero: tick.value === 0 }"
              >
                {{ tick.label }}
              </text>
            </g>

            <!-- Minor log-frequency grid -->
            <line
              v-for="tick in xMinorTicks"
              :key="`xm-${tick.frequency}`"
              :x1="tick.x"
              :x2="tick.x"
              :y1="MARGIN.top"
              :y2="MARGIN.top + PLOT_H"
              class="grid-v minor"
            />

            <!-- Major log-frequency grid + labels -->
            <g v-for="tick in xTicks" :key="`x-${tick.frequency}`">
              <line
                :x1="tick.x"
                :x2="tick.x"
                :y1="MARGIN.top"
                :y2="MARGIN.top + PLOT_H"
                class="grid-v"
              />
              <line
                :x1="tick.x"
                :x2="tick.x"
                :y1="MARGIN.top + PLOT_H"
                :y2="MARGIN.top + PLOT_H + 5"
                class="axis-tick"
              />
              <text
                :x="tick.x"
                :y="MARGIN.top + PLOT_H + 20"
                text-anchor="middle"
                class="axis-label x-label"
              >
                {{ tick.label }}
              </text>
            </g>

            <!-- Axes -->
            <line
              :x1="MARGIN.left"
              :x2="MARGIN.left"
              :y1="MARGIN.top"
              :y2="MARGIN.top + PLOT_H"
              class="axis-line"
            />
            <line
              :x1="MARGIN.left"
              :x2="MARGIN.left + PLOT_W"
              :y1="MARGIN.top + PLOT_H"
              :y2="MARGIN.top + PLOT_H"
              class="axis-line"
            />
            <text
              :x="MARGIN.left + PLOT_W / 2"
              :y="VIEW_H - 5"
              text-anchor="middle"
              class="axis-title"
            >
              频率（Hz，对数刻度）
            </text>
            <text
              :x="15"
              :y="MARGIN.top + PLOT_H / 2"
              text-anchor="middle"
              class="axis-title"
              :transform="`rotate(-90 15 ${MARGIN.top + PLOT_H / 2})`"
            >
              增益（dB）
            </text>

            <!-- Non-current levels: all visible, low emphasis -->
            <g class="curves-dim">
              <path
                v-for="curve in dimCurves"
                :key="curve.key"
                :d="curve.d"
                fill="none"
                :stroke="curve.color"
                :stroke-width="curve.width"
                :stroke-dasharray="curve.dash"
                :opacity="curve.opacity"
                stroke-linejoin="round"
                stroke-linecap="round"
              />
            </g>

            <!-- Current level halo -->
            <g class="curves-glow">
              <path
                v-for="curve in currentCurves"
                :key="`glow-${curve.key}`"
                :d="curve.d"
                fill="none"
                :stroke="curve.color"
                stroke-width="9"
                opacity="0.17"
                stroke-linejoin="round"
                stroke-linecap="round"
              />
            </g>

            <!-- Current level highlighted curves -->
            <g class="curves-current">
              <path
                v-for="curve in currentCurves"
                :key="curve.key"
                :d="curve.d"
                fill="none"
                :stroke="curve.color"
                :stroke-width="curve.width"
                :stroke-dasharray="curve.dash"
                stroke-linejoin="round"
                stroke-linecap="round"
              />
            </g>

            <!-- Hovered frequency guide -->
            <g v-if="hoveredBand && hoveredX !== null" class="hover-guides">
              <line
                :x1="hoveredX"
                :x2="hoveredX"
                :y1="MARGIN.top"
                :y2="MARGIN.top + PLOT_H"
                class="crosshair-line"
              />
              <circle
                v-for="dot in hoveredDots"
                :key="`hover-dot-${dot.key}`"
                :cx="dot.x"
                :cy="dot.y"
                r="4.6"
                :fill="dot.color"
                class="hover-dot"
              />
            </g>

            <!-- Data points on the highlighted level -->
            <g class="current-dots">
              <template v-for="curve in currentCurves" :key="`dots-${curve.key}`">
                <circle
                  v-for="point in curve.points"
                  :key="`${curve.key}-${point.index}`"
                  :cx="point.x"
                  :cy="point.y"
                  r="3.2"
                  :fill="curve.color"
                  class="point-dot"
                />
              </template>
            </g>
          </svg>

          <!-- Hover tooltip -->
          <div v-if="tooltipData" class="chart-tooltip" :style="tooltipStyle">
            <div class="tt-head">
              <strong>{{ tooltipData.frequency }} Hz</strong>
              <span>第 {{ tooltipData.index + 1 }} / {{ bands.length }} 频段</span>
            </div>
            <div
              v-for="row in tooltipData.rows"
              :key="row.key"
              class="tt-row"
              :class="{ current: row.current }"
            >
              <span class="tt-swatch" :style="{ background: row.color }"></span>
              <span class="tt-name">L{{ row.level }} · {{ channelLabel(row.channel) }}</span>
              <span class="tt-value">{{ formatDb(row.db) }}</span>
              <span class="tt-raw">原始 {{ row.raw }}</span>
            </div>
            <div v-if="tooltipData.allMin !== null && tooltipData.allMax !== null" class="tt-foot">
              全级范围 {{ formatDb(tooltipData.allMin) }} ~ {{ formatDb(tooltipData.allMax) }}
            </div>
          </div>
        </div>

        <div class="chart-footer">
          <div class="footer-stats">
            <span
              v-for="stat in currentStats"
              :key="stat.channel"
              class="stat-pill"
              :style="{ '--lv-color': levelColor(previewLevel) }"
            >
              <strong>当前 L{{ previewLevel }} · {{ channelLabel(stat.channel) }}</strong>
              <span>最大 {{ formatDb(stat.max.db) }} @ {{ stat.max.frequency }} Hz</span>
              <span>最小 {{ formatDb(stat.min.db) }} @ {{ stat.min.frequency }} Hz</span>
            </span>
          </div>
          <div class="footer-hints">
            <span>
              <template v-if="channelMode === 'both'">实线 = 左声道，虚线 = 右声道；</template>
              点击上方级别切换当前高亮，悬停图表查看各频段数值。
            </span>
            <span v-if="bandErrorCount > 0" class="footer-error">
              <Icon name="alert" :size="12" />
              频段中存在 {{ bandErrorCount }} 个规则错误，曲线按基准回退值绘制。
            </span>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.frequency-chart {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 24px;
}

.chart-empty {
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

.empty-icon {
  width: 48px;
  height: 48px;
  border-radius: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(90, 209, 230, 0.08);
  color: var(--accent);
  border: 1px solid rgba(90, 209, 230, 0.16);
  margin-bottom: 4px;
}

.chart-empty strong {
  font-size: 13.5px;
  color: var(--text);
}

.chart-empty p {
  margin: 0;
  max-width: 460px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-muted);
}

.chart-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.chart-title {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.chart-icon {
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

.chart-title h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  color: var(--text);
  line-height: 1.4;
}

.chart-title p {
  margin: 2px 0 0;
  font-size: 11px;
  line-height: 1.55;
  color: var(--text-muted);
}

.channel-switch {
  flex: none;
  display: inline-flex;
  padding: 3px;
  gap: 2px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: rgba(0, 0, 0, 0.2);
}

.channel-button {
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition:
    color 0.15s ease,
    background 0.15s ease,
    border-color 0.15s ease;
}

.channel-button:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.channel-button.active {
  color: var(--accent);
  background: rgba(90, 209, 230, 0.13);
  border-color: rgba(90, 209, 230, 0.26);
}

.chart-card {
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  background: var(--bg-panel);
  overflow: hidden;
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.025) inset;
}

.chart-card-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 13px 9px;
  border-bottom: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.012);
}

.legend-levels {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.legend-caption {
  flex: none;
  font-size: 10px;
  letter-spacing: 0.04em;
  color: var(--text-faint);
  white-space: nowrap;
}

.level-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  min-width: 0;
}

.level-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 23px;
  padding: 0 5px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.022);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10px;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    background 0.14s ease,
    color 0.14s ease,
    transform 0.1s ease;
}

.level-chip em {
  font-style: normal;
  font-family: var(--font-sans);
  font-size: 8.5px;
  color: var(--text-faint);
}

.level-chip:hover,
.level-chip.hovered {
  border-color: color-mix(in srgb, var(--lv-color) 55%, transparent);
  color: var(--text);
  background: color-mix(in srgb, var(--lv-color) 10%, transparent);
}

.level-chip.center:not(.active) {
  border-color: rgba(245, 184, 92, 0.24);
  color: var(--delta);
}

.level-chip.active {
  color: #fff;
  border-color: var(--lv-color);
  background: color-mix(in srgb, var(--lv-color) 20%, transparent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--lv-color) 14%, transparent);
}

.chip-swatch {
  width: 10px;
  height: 2px;
  border-radius: 2px;
  background: var(--lv-color);
  flex: none;
}

.level-chip.active .chip-swatch {
  height: 3px;
  box-shadow: 0 0 6px var(--lv-color);
}

.chart-plot-wrap {
  position: relative;
  padding: 10px 10px 4px;
  touch-action: none;
}

.chart-svg {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
  user-select: none;
}

.plot-bg {
  fill: rgba(5, 9, 15, 0.55);
  stroke: rgba(255, 255, 255, 0.045);
  stroke-width: 1;
}

.grid-h {
  stroke: rgba(255, 255, 255, 0.06);
  stroke-width: 1;
}

.grid-h.zero {
  stroke: rgba(255, 255, 255, 0.22);
  stroke-dasharray: 4 4;
}

.grid-v {
  stroke: rgba(255, 255, 255, 0.065);
  stroke-width: 1;
}

.grid-v.minor {
  stroke: rgba(255, 255, 255, 0.025);
}

.axis-line {
  stroke: rgba(255, 255, 255, 0.16);
  stroke-width: 1;
}

.axis-tick {
  stroke: rgba(255, 255, 255, 0.2);
  stroke-width: 1;
}

.axis-label {
  fill: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
}

.axis-label.zero {
  fill: var(--text-muted);
}

.axis-label.x-label {
  fill: var(--text-muted);
}

.axis-title {
  fill: var(--text-faint);
  font-family: var(--font-sans);
  font-size: 10.5px;
}

.crosshair-line {
  stroke: rgba(255, 255, 255, 0.32);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.hover-dot {
  stroke: #0b1017;
  stroke-width: 1.6;
}

.point-dot {
  stroke: #0a0f16;
  stroke-width: 1.3;
}

.chart-tooltip {
  position: absolute;
  z-index: 5;
  min-width: 188px;
  max-width: 250px;
  padding: 8px 10px 7px;
  border-radius: 9px;
  border: 1px solid var(--border-strong);
  background: rgba(13, 18, 28, 0.96);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  pointer-events: none;
  backdrop-filter: blur(8px);
}

.tt-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 5px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--border);
}

.tt-head strong {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 650;
  color: var(--text);
}

.tt-head span {
  font-size: 9px;
  color: var(--text-faint);
  white-space: nowrap;
}

.tt-row {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 2px 0;
  font-size: 10px;
  line-height: 1.45;
  color: var(--text-muted);
}

.tt-row.current {
  color: var(--text);
}

.tt-swatch {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
}

.tt-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tt-value {
  flex: none;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  color: var(--text);
}

.tt-raw {
  flex: none;
  font-family: var(--font-mono);
  font-size: 8.5px;
  color: var(--text-faint);
}

.tt-foot {
  margin-top: 5px;
  padding-top: 5px;
  border-top: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--text-faint);
}

.chart-footer {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 14px;
  padding: 9px 14px 10px;
  border-top: 1px solid var(--border);
  background: rgba(0, 0, 0, 0.12);
}

.footer-stats {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.stat-pill {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--lv-color) 28%, transparent);
  background: color-mix(in srgb, var(--lv-color) 7%, transparent);
  font-size: 10px;
  line-height: 1.45;
  color: var(--text-muted);
}

.stat-pill strong {
  font-weight: 600;
  color: var(--lv-color);
  white-space: nowrap;
}

.stat-pill span {
  font-family: var(--font-mono);
  font-size: 9.5px;
  white-space: nowrap;
}

.footer-hints {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
  max-width: 400px;
  font-size: 10px;
  line-height: 1.5;
  color: var(--text-faint);
  text-align: right;
}

.footer-error {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--delta);
}

@media (max-width: 1260px) {
  .legend-levels {
    align-items: flex-start;
  }

  .legend-caption {
    padding-top: 4px;
  }

  .footer-hints {
    align-items: flex-start;
    text-align: left;
    max-width: none;
  }
}
</style>
