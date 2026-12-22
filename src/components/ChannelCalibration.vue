<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import type { TuningDraft, TuningInfo } from "../core/dax";
import {
  CALIBRATION_FREQUENCIES,
  DEFAULT_APPLY_MULTIPLIER,
  DEFAULT_FIT_RANGE,
  applyCalibrationPlan,
  buildSuggestions,
  commonReferenceOffset,
  countBandsInFitRange,
  formatSignedDb,
  formatSignedRaw,
  getCurrentBaseRaw,
  isFrequencyInFitRange,
  normalizeBands,
  normalizeFitRange,
  normalizeSpectrum,
  type CalibrationBand,
  type ChannelId,
  type FitMode,
  type MeasuredChannelData,
  type SpectrumPoint,
} from "../core/measurement";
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
import { isMicrophoneSupported, measureChannel, measureStereo } from "../services/audioMeasure";
import { showToast } from "../composables/toast";
import Icon from "./Icon.vue";

const props = defineProps<{
  info: TuningInfo;
  draft: TuningDraft;
}>();

const emit = defineEmits<{
  (event: "apply", updates: Record<string, string>): void;
}>();

const VIEW_W = 920;
const VIEW_H = 340;
const MARGIN = { top: 18, right: 18, bottom: 38, left: 52 };
const PLOT_W = VIEW_W - MARGIN.left - MARGIN.right;
const PLOT_H = VIEW_H - MARGIN.top - MARGIN.bottom;
const FREQ_TICKS = buildFrequencyTicks(CHART_FREQ_MIN, CHART_FREQ_MAX);

const MIC_SUPPORTED = isMicrophoneSupported();

const CHANNELS: { id: ChannelId; title: string; subtitle: string }[] = [
  { id: "left", title: "左声道", subtitle: "LEFT ONLY" },
  { id: "right", title: "右声道", subtitle: "RIGHT ONLY" },
];

const MODE_OPTIONS: { id: FitMode; label: string; short: string; hint: string }[] = [
  {
    id: "average",
    label: "拟合左右平均",
    short: "左右平均",
    hint: "左右都向二者平均值靠拢",
  },
  {
    id: "left-to-right",
    label: "左拟合右",
    short: "以右为准",
    hint: "以右声道实测为目标，只调整左声道",
  },
  {
    id: "right-to-left",
    label: "右拟合左",
    short: "以左为准",
    hint: "以左声道实测为目标，只调整右声道",
  },
];

type MeasureMode = "sequential" | "stereo";

const MEASURE_MODE_OPTIONS: { id: MeasureMode; label: string; short: string; hint: string }[] = [
  {
    id: "sequential",
    label: "单麦顺序模式",
    short: "左 / 右声道依次播放测量",
    hint: "用一只麦克风依次播放并测量左、右声道（原有方式）。切换测量模式会清除已有测量结果。",
  },
  {
    id: "stereo",
    label: "双声道模式",
    short: "立体声输入 · 双麦克风同时对比",
    hint: "左右扬声器同时播放独立粉红噪声，麦克风输入的左、右声道分别作为左、右扬声器的实测响应；可使用左右拾音分别对准左右扬声器的立体声麦克风，或两支麦克风分别指向左右扬声器。切换测量模式会清除已有测量结果。",
  },
];

const measurements = reactive<Record<ChannelId, MeasuredChannelData | null>>({
  left: null,
  right: null,
});
const channelState = reactive<Record<ChannelId, { measuring: boolean; progress: number; error: string }>>({
  left: { measuring: false, progress: 0, error: "" },
  right: { measuring: false, progress: 0, error: "" },
});
const stereoState = reactive({ measuring: false, progress: 0, error: "" });
const measureMode = ref<MeasureMode>("sequential");
const activeChannel = ref<ChannelId | null>(null);
const isMeasuring = computed(() => activeChannel.value !== null || stereoState.measuring);
const measureModeOption = computed(
  () => MEASURE_MODE_OPTIONS.find((option) => option.id === measureMode.value) ?? MEASURE_MODE_OPTIONS[0],
);
const fitMode = ref<FitMode>("average");
const multiplierText = ref(String(DEFAULT_APPLY_MULTIPLIER));
const applied = ref(false);
const appliedBaseValues = ref<Record<string, string> | null>(null);
let abortController: AbortController | null = null;

const safeMultiplier = computed(() => {
  const text = String(multiplierText.value ?? "").trim();
  if (text === "") return DEFAULT_APPLY_MULTIPLIER;
  const raw = Number(text);
  if (!Number.isFinite(raw)) return DEFAULT_APPLY_MULTIPLIER;
  return Math.min(1, Math.max(0.05, raw));
});
const multiplierLabel = computed(() => {
  const text = safeMultiplier.value.toFixed(2).replace(/\.?0+$/, "");
  return text || "0";
});

const fitLowText = ref(String(DEFAULT_FIT_RANGE.lowHz));
const fitHighText = ref(String(DEFAULT_FIT_RANGE.highHz));

function parseFitBound(text: string, fallback: number): number {
  const trimmed = String(text ?? "").trim();
  if (trimmed === "") return fallback;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : fallback;
}

const fitRange = computed(() =>
  normalizeFitRange(
    parseFitBound(fitLowText.value, DEFAULT_FIT_RANGE.lowHz),
    parseFitBound(fitHighText.value, DEFAULT_FIT_RANGE.highHz),
  ),
);
const fitBandCount = computed(() => countBandsInFitRange(CALIBRATION_FREQUENCIES, fitRange.value));
const fitRangeLabel = computed(() => `${fitRange.value.lowHz}–${fitRange.value.highHz} Hz`);

function onFitLowInput(event: Event): void {
  fitLowText.value = (event.target as HTMLInputElement).value;
}

function onFitHighInput(event: Event): void {
  fitHighText.value = (event.target as HTMLInputElement).value;
}

function onFitRangeBlur(): void {
  const range = fitRange.value;
  fitLowText.value = String(range.lowHz);
  fitHighText.value = String(range.highHz);
}

const modeOption = computed(() => MODE_OPTIONS.find((option) => option.id === fitMode.value) ?? MODE_OPTIONS[0]);

const bands = computed<CalibrationBand[]>(() => {
  const group = props.info.groups.find((item) => item.id === "optimizer-bands");
  if (!group) return [];
  const out: CalibrationBand[] = [];
  for (const row of group.bandRows) {
    const gainLeft = row.fields.gain_left;
    const gainRight = row.fields.gain_right;
    const frequency = Number(row.frequency);
    if (!gainLeft || !gainRight || !Number.isFinite(frequency) || frequency <= 0) continue;
    out.push({ frequency, gainLeft, gainRight });
  }
  return out;
});

const commonOffset = computed(() =>
  commonReferenceOffset(measurements.left?.bands ?? null, measurements.right?.bands ?? null),
);
const leftBands = computed(() => normalizeBands(measurements.left?.bands ?? null, commonOffset.value));
const rightBands = computed(() => normalizeBands(measurements.right?.bands ?? null, commonOffset.value));
const leftSpectrum = computed(() =>
  normalizeSpectrum(measurements.left?.spectrum ?? null, commonOffset.value),
);
const rightSpectrum = computed(() =>
  normalizeSpectrum(measurements.right?.spectrum ?? null, commonOffset.value),
);
const bothMeasured = computed(() => Boolean(leftBands.value && rightBands.value));

const suggestions = computed(() => {
  if (!leftBands.value || !rightBands.value) return [];
  return buildSuggestions(
    leftBands.value,
    rightBands.value,
    fitMode.value,
    safeMultiplier.value,
    fitRange.value,
  );
});
/** Base values used for the preview: after applying, keep showing the applied change. */
const previewBaseValues = computed(() =>
  applied.value && appliedBaseValues.value ? appliedBaseValues.value : props.draft.baseValues,
);
const plan = computed(() =>
  applyCalibrationPlan(suggestions.value, bands.value, previewBaseValues.value),
);
const changedKeys = computed(() => Object.keys(plan.value.updates));

interface SuggestionRowView {
  frequency: number;
  leftDb: number;
  rightDb: number;
  diffDb: number;
  inRange: boolean;
  leftDeltaRaw: number;
  rightDeltaRaw: number;
  currentLeft: number;
  currentRight: number;
  newLeft: number;
  newRight: number;
}

const suggestionRows = computed<SuggestionRowView[]>(() => {
  if (!bothMeasured.value) return [];
  const bandIndex = new Map(bands.value.map((band, index) => [band.frequency, index]));
  return suggestions.value.map((row) => {
    const index = bandIndex.get(row.frequency) ?? -1;
    const band = index >= 0 ? bands.value[index] : null;
    const currentLeft = band ? getCurrentBaseRaw(band.gainLeft, previewBaseValues.value) : 0;
    const currentRight = band ? getCurrentBaseRaw(band.gainRight, previewBaseValues.value) : 0;
    return {
      frequency: row.frequency,
      leftDb: row.leftDb,
      rightDb: row.rightDb,
      diffDb: row.diffDb,
      inRange: row.inRange,
      leftDeltaRaw: row.leftDeltaRaw,
      rightDeltaRaw: row.rightDeltaRaw,
      currentLeft,
      currentRight,
      newLeft: index >= 0 ? plan.value.newLeft[index] : currentLeft,
      newRight: index >= 0 ? plan.value.newRight[index] : currentRight,
    };
  });
});

const maxAdjustRaw = computed(() => {
  let max = 0;
  for (const row of suggestionRows.value) {
    max = Math.max(max, Math.abs(row.leftDeltaRaw), Math.abs(row.rightDeltaRaw));
  }
  return max;
});

const suggestionSignature = computed(() =>
  JSON.stringify([
    fitMode.value,
    safeMultiplier.value,
    fitRange.value.lowHz,
    fitRange.value.highHz,
    suggestions.value.map((row) => [row.frequency, row.leftDeltaRaw, row.rightDeltaRaw]),
  ]),
);
watch(suggestionSignature, () => {
  applied.value = false;
  appliedBaseValues.value = null;
});

const canApply = computed(
  () => bothMeasured.value && !applied.value && !isMeasuring.value && changedKeys.value.length > 0,
);
const applyLabel = computed(() => {
  if (applied.value) return "已应用建议";
  if (!bothMeasured.value) return "请先完成左右声道测量";
  if (fitBandCount.value === 0) return "拟合范围内没有频段";
  if (changedKeys.value.length === 0) return "当前已匹配，无需调整";
  return `一键应用建议（×${multiplierLabel.value} · ${changedKeys.value.length} 个字段）`;
});

function formatDbDelta(db: number): string {
  const fixed = Math.abs(db) < 0.005 ? 0 : db;
  const sign = fixed > 0 ? "+" : "";
  return `${sign}${fixed.toFixed(2)} dB`;
}

function formatReferenceLevel(db: number): string {
  return `${db.toFixed(1)} dBFS`;
}

function channelMeasured(channel: ChannelId): boolean {
  return measurements[channel] !== null;
}

function weakSignal(channel: ChannelId): boolean {
  const data = measurements[channel];
  return Boolean(data && data.referenceLevel < -80);
}

const stereoWeak = computed(() => weakSignal("left") || weakSignal("right"));

function onMultiplierInput(event: Event): void {
  multiplierText.value = (event.target as HTMLInputElement).value;
}

function onMultiplierBlur(): void {
  multiplierText.value = multiplierLabel.value;
}

async function runMeasurement(channel: ChannelId): Promise<void> {
  if (isMeasuring.value) return;
  activeChannel.value = channel;
  channelState[channel] = { measuring: true, progress: 0, error: "" };
  const controller = new AbortController();
  abortController = controller;
  try {
    const data = await measureChannel(channel, {
      signal: controller.signal,
      onProgress: (ratio) => {
        channelState[channel].progress = ratio;
      },
    });
    measurements[channel] = data;
    channelState[channel] = { measuring: false, progress: 0, error: "" };
    if (data.referenceLevel < -80) {
      showToast(
        `${channel === "left" ? "左声道" : "右声道"}信号偏弱，请调高音量或检查麦克风位置后重新测量`,
        "warning",
        5200,
      );
    } else {
      showToast(`${channel === "left" ? "左声道" : "右声道"}测量完成`, "success");
    }
  } catch (error) {
    const aborted =
      controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError");
    if (aborted) {
      channelState[channel] = { measuring: false, progress: 0, error: "" };
    } else {
      const message = error instanceof Error ? error.message : String(error);
      channelState[channel] = { measuring: false, progress: 0, error: message };
      showToast(`${channel === "left" ? "左声道" : "右声道"}测量失败：${message}`, "error", 6200);
    }
  } finally {
    if (abortController === controller) abortController = null;
    if (activeChannel.value === channel) activeChannel.value = null;
  }
}

async function runStereoMeasurement(): Promise<void> {
  if (isMeasuring.value) return;
  stereoState.measuring = true;
  stereoState.progress = 0;
  stereoState.error = "";
  const controller = new AbortController();
  abortController = controller;
  try {
    const result = await measureStereo({
      signal: controller.signal,
      onProgress: (ratio) => {
        stereoState.progress = ratio;
      },
    });
    measurements.left = result.left;
    measurements.right = result.right;
    channelState.left = { measuring: false, progress: 0, error: "" };
    channelState.right = { measuring: false, progress: 0, error: "" };
    stereoState.measuring = false;
    stereoState.progress = 0;
    if (result.left.referenceLevel < -80 || result.right.referenceLevel < -80) {
      showToast("双声道输入信号偏弱，请调高音量或检查麦克风位置后重新测量", "warning", 5200);
    } else {
      showToast("双声道测量完成", "success");
    }
  } catch (error) {
    const aborted =
      controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError");
    if (aborted) {
      stereoState.measuring = false;
      stereoState.progress = 0;
    } else {
      const message = error instanceof Error ? error.message : String(error);
      stereoState.measuring = false;
      stereoState.progress = 0;
      stereoState.error = message;
      showToast(`双声道测量失败：${message}`, "error", 6400);
    }
  } finally {
    if (abortController === controller) abortController = null;
  }
}

function stopMeasurement(): void {
  abortController?.abort();
}

function clearChannel(channel: ChannelId): void {
  if (isMeasuring.value) return;
  measurements[channel] = null;
  channelState[channel] = { measuring: false, progress: 0, error: "" };
}

function clearAll(): void {
  if (isMeasuring.value) return;
  clearChannel("left");
  clearChannel("right");
  stereoState.progress = 0;
  stereoState.error = "";
}

function resetMeasurements(): void {
  measurements.left = null;
  measurements.right = null;
  channelState.left = { measuring: false, progress: 0, error: "" };
  channelState.right = { measuring: false, progress: 0, error: "" };
  stereoState.measuring = false;
  stereoState.progress = 0;
  stereoState.error = "";
  applied.value = false;
  appliedBaseValues.value = null;
}

function setMeasureMode(mode: MeasureMode): void {
  if (mode === measureMode.value || isMeasuring.value) return;
  measureMode.value = mode;
  resetMeasurements();
}

function applySuggestions(): void {
  if (!canApply.value) return;
  const updates = { ...plan.value.updates };
  if (Object.keys(updates).length === 0) return;
  appliedBaseValues.value = { ...props.draft.baseValues };
  emit("apply", updates);
  applied.value = true;
}

/* ---------------------------------- chart --------------------------------- */

function xForFrequency(frequency: number): number {
  return MARGIN.left + logFrequencyPosition(frequency, CHART_FREQ_MIN, CHART_FREQ_MAX) * PLOT_W;
}

function yForDb(db: number): number {
  const { min, max } = dbDomain.value;
  return MARGIN.top + ((max - db) / (max - min)) * PLOT_H;
}

const dbDomain = computed(() => {
  const values: number[] = [0];
  for (const point of leftSpectrum.value) values.push(point.db);
  for (const point of rightSpectrum.value) values.push(point.db);
  return buildDbDomain(values);
});

function spectrumPath(points: SpectrumPoint[]): string {
  if (points.length === 0) return "";
  return points
    .map((point, index) => {
      const x = xForFrequency(point.frequency).toFixed(1);
      const y = yForDb(point.db).toFixed(1);
      return `${index === 0 ? "M" : "L"}${x} ${y}`;
    })
    .join(" ");
}

const leftPath = computed(() => spectrumPath(leftSpectrum.value));
const rightPath = computed(() => spectrumPath(rightSpectrum.value));

const targetSpectrum = computed<SpectrumPoint[]>(() => {
  if (!bothMeasured.value) return [];
  if (fitMode.value === "left-to-right") return rightSpectrum.value;
  if (fitMode.value === "right-to-left") return leftSpectrum.value;
  if (leftSpectrum.value.length !== rightSpectrum.value.length) return [];
  return leftSpectrum.value.map((point, index) => ({
    frequency: point.frequency,
    db: (point.db + rightSpectrum.value[index].db) / 2,
  }));
});
const targetPath = computed(() => spectrumPath(targetSpectrum.value));

function bandPoints(
  bandsRel: number[] | null,
): { frequency: number; x: number; y: number; inRange: boolean }[] {
  if (!bandsRel) return [];
  return bandsRel.map((db, index) => {
    const frequency = bands.value[index]?.frequency ?? CALIBRATION_FREQUENCIES[index] ?? 0;
    return {
      frequency,
      x: xForFrequency(frequency),
      y: yForDb(db),
      inRange: isFrequencyInFitRange(frequency, fitRange.value),
    };
  });
}
const leftDots = computed(() => bandPoints(leftBands.value));
const rightDots = computed(() => bandPoints(rightBands.value));

const xTicks = computed(() =>
  FREQ_TICKS.filter(isMajorFrequencyTick).map((frequency) => ({
    frequency,
    x: xForFrequency(frequency),
    label: formatFrequencyTick(frequency),
  })),
);
const xMinorTicks = computed(() =>
  FREQ_TICKS.filter((frequency) => !isMajorFrequencyTick(frequency)).map((frequency) => ({
    frequency,
    x: xForFrequency(frequency),
  })),
);
const yTicks = computed(() =>
  dbDomain.value.ticks.map((value) => ({
    value,
    y: yForDb(value),
    label: value > 0 ? `+${value}` : String(value),
  })),
);

const fitRangeGeometry = computed(() => {
  const lowX = xForFrequency(fitRange.value.lowHz);
  const highX = xForFrequency(fitRange.value.highHz);
  const plotRight = MARGIN.left + PLOT_W;
  return {
    lowX,
    highX,
    leftWidth: Math.max(0, lowX - MARGIN.left),
    rightWidth: Math.max(0, plotRight - highX),
  };
});

watch(
  () => props.info.name,
  () => {
    abortController?.abort();
    activeChannel.value = null;
    resetMeasurements();
  },
);

onBeforeUnmount(() => {
  abortController?.abort();
});
</script>

<template>
  <div class="calibration">
    <header class="cal-head">
      <div class="cal-title">
        <span class="cal-icon"><Icon name="mic" :size="19" /></span>
        <div>
          <h2>声道校准 · 实测拟合</h2>
          <p>
            分别或通过双声道输入同时测量左 / 右扬声器的频响，比较 20 频段实测响应，自动给出
            <code>audio-optimizer-bands</code> 基准增益的调整建议。
          </p>
        </div>
      </div>
      <div class="cal-head-side">
        <span class="mic-status" :class="{ ok: MIC_SUPPORTED }">
          <Icon name="mic" :size="13" />
          {{ MIC_SUPPORTED ? "麦克风可用" : "当前环境不支持麦克风" }}
        </span>
        <button
          v-if="measurements.left || measurements.right"
          type="button"
          class="text-btn"
          :disabled="isMeasuring"
          @click="clearAll"
        >
          清除测量
        </button>
      </div>
    </header>

    <div v-if="!MIC_SUPPORTED" class="cal-banner error">
      <Icon name="alert" :size="15" />
      <span>
        当前环境无法访问麦克风：请使用 Chrome / Edge，并通过 HTTPS 或 localhost 打开页面，同时允许麦克风权限。
        也可以在支持麦克风的设备上测量后把结果用于调音。
      </span>
    </div>

    <div class="measure-mode-bar">
      <div class="measure-mode-group" role="radiogroup" aria-label="测量模式">
        <button
          v-for="option in MEASURE_MODE_OPTIONS"
          :key="option.id"
          type="button"
          role="radio"
          class="measure-mode-btn"
          :class="{ active: measureMode === option.id }"
          :aria-checked="measureMode === option.id"
          :disabled="isMeasuring"
          :title="option.hint"
          @click="setMeasureMode(option.id)"
        >
          <strong>{{ option.label }}</strong>
          <span>{{ option.short }}</span>
        </button>
      </div>
      <p class="measure-mode-hint">{{ measureModeOption.hint }}</p>
    </div>

    <div v-if="measureMode === 'sequential'" class="channel-grid">
      <section
        v-for="channel in CHANNELS"
        :key="channel.id"
        class="channel-card"
        :class="[channel.id, { measuring: channelState[channel.id].measuring, measured: channelMeasured(channel.id) }]"
      >
        <div class="cc-head">
          <span class="cc-badge"><Icon name="mic" :size="16" /></span>
          <div class="cc-title">
            <strong>{{ channel.title }}</strong>
            <span>{{ channel.subtitle }} · 仅{{ channel.title }}发声</span>
          </div>
          <span
            class="cc-state"
            :class="{
              done: channelMeasured(channel.id),
              active: channelState[channel.id].measuring,
              weak: weakSignal(channel.id),
            }"
          >
            {{
              channelState[channel.id].measuring
                ? `测量中 ${Math.round(channelState[channel.id].progress * 100)}%`
                : channelMeasured(channel.id)
                  ? weakSignal(channel.id)
                    ? "信号偏弱"
                    : "已测量"
                  : "未测量"
            }}
          </span>
        </div>

        <p class="cc-desc">
          播放约 3 秒粉红噪声（20 Hz–20 kHz），另一声道保持静音；用麦克风采集该通道的实际频响并按粉红噪声斜率补偿。
        </p>

        <div v-if="channelState[channel.id].measuring" class="cc-progress" aria-hidden="true">
          <span :style="{ width: `${Math.round(channelState[channel.id].progress * 100)}%` }"></span>
        </div>

        <div v-if="measurements[channel.id]" class="cc-result">
          <span>参考电平 300–4 kHz</span>
          <strong>{{ formatReferenceLevel(measurements[channel.id]!.referenceLevel) }}</strong>
          <em v-if="weakSignal(channel.id)">信号较弱，请调高音量</em>
        </div>

        <p v-if="channelState[channel.id].error" class="cc-error">
          <Icon name="alert" :size="12" />
          <span>{{ channelState[channel.id].error }}</span>
        </p>

        <div class="cc-actions">
          <button
            v-if="channelState[channel.id].measuring"
            type="button"
            class="ghost-button"
            @click="stopMeasurement"
          >
            <Icon name="x" :size="15" />
            停止测量
          </button>
          <button
            v-else
            type="button"
            class="primary-button"
            :disabled="!MIC_SUPPORTED || isMeasuring"
            @click="runMeasurement(channel.id)"
          >
            <Icon name="wave" :size="15" />
            {{ channelMeasured(channel.id) ? `重新测量${channel.title}` : `播放并测量${channel.title}` }}
          </button>
          <button
            v-if="channelMeasured(channel.id) && !channelState[channel.id].measuring"
            type="button"
            class="text-btn"
            :disabled="isMeasuring"
            @click="clearChannel(channel.id)"
          >
            清除
          </button>
        </div>
      </section>
    </div>

    <section
      v-else
      class="channel-card stereo-card"
      :class="{ measuring: stereoState.measuring, measured: bothMeasured }"
    >
      <div class="cc-head">
        <span class="cc-badge"><Icon name="mic" :size="16" /></span>
        <div class="cc-title">
          <strong>双声道输入测量</strong>
          <span>STEREO INPUT · 左右扬声器同时发声</span>
        </div>
        <span
          class="cc-state"
          :class="{
            done: bothMeasured && !stereoWeak,
            active: stereoState.measuring,
            weak: bothMeasured && stereoWeak,
          }"
        >
          {{
            stereoState.measuring
              ? `测量中 ${Math.round(stereoState.progress * 100)}%`
              : bothMeasured
                ? stereoWeak
                  ? "信号偏弱"
                  : "已测量"
                : "未测量"
          }}
        </span>
      </div>

      <p class="cc-desc">
        左右扬声器同时播放约 3 秒独立粉红噪声（20 Hz–20 kHz），麦克风输入的左、右声道分别作为左、右扬声器的实测响应。
        适用于左右拾音分别对准左右扬声器的立体声麦克风，或两支麦克风分别指向左右扬声器。
      </p>

      <div v-if="stereoState.measuring" class="cc-progress" aria-hidden="true">
        <span :style="{ width: `${Math.round(stereoState.progress * 100)}%` }"></span>
      </div>

      <div v-if="measurements.left && measurements.right" class="cc-result">
        <span>左输入参考电平 300–4 kHz</span>
        <strong>{{ formatReferenceLevel(measurements.left.referenceLevel) }}</strong>
        <span>右输入参考电平 300–4 kHz</span>
        <strong>{{ formatReferenceLevel(measurements.right.referenceLevel) }}</strong>
        <em v-if="stereoWeak">至少一路信号较弱，请调高音量</em>
      </div>

      <p v-if="stereoState.error" class="cc-error">
        <Icon name="alert" :size="12" />
        <span>{{ stereoState.error }}</span>
      </p>

      <div class="cc-actions">
        <button
          v-if="stereoState.measuring"
          type="button"
          class="ghost-button"
          @click="stopMeasurement"
        >
          <Icon name="x" :size="15" />
          停止测量
        </button>
        <button
          v-else
          type="button"
          class="primary-button"
          :disabled="!MIC_SUPPORTED || isMeasuring"
          @click="runStereoMeasurement"
        >
          <Icon name="wave" :size="15" />
          {{ bothMeasured ? "重新测量双声道" : "播放并测量双声道" }}
        </button>
        <button
          v-if="bothMeasured && !stereoState.measuring"
          type="button"
          class="text-btn"
          :disabled="isMeasuring"
          @click="clearAll"
        >
          清除
        </button>
      </div>
    </section>

    <div class="cal-tips">
      <span><Icon name="info" :size="13" /></span>
      <p v-if="measureMode === 'sequential'">
        测量提示：把系统音量固定在常用参考档（例如对应 L7 / L10 的音量）并保持不动；测试期间不要移动麦克风；
        两个声道分别测量，关闭其他应用的声音。页面会请求关闭回声消除/降噪/自动增益的原始麦克风输入。
      </p>
      <p v-else>
        双声道测量提示：左右输入通道的灵敏度与频响差异会直接计入对比结果，建议使用同一型号麦克风并保持相同增益与距离；
        测量时把系统音量固定在常用参考档，不要移动麦克风，关闭其他应用声音。页面会请求关闭回声消除/降噪/自动增益的原始输入。
      </p>
    </div>

    <!-- Frequency response chart -->
    <section class="chart-card">
      <div class="chart-head">
        <div>
          <h3>实测频率响应</h3>
          <p>对数频率轴 20 Hz – 20 kHz · 纵轴为相对中频的 dB（粉红噪声已补偿，理想平直为 0 dB）· 阴影为拟合范围外</p>
        </div>
        <div class="chart-legend">
          <span class="lg"><i class="sample left"></i>左声道</span>
          <span class="lg"><i class="sample right"></i>右声道</span>
          <span v-if="bothMeasured" class="lg"><i class="sample target"></i>目标（{{ modeOption.short }}）</span>
        </div>
      </div>

      <div v-if="!measurements.left && !measurements.right" class="chart-empty">
        <span class="empty-icon"><Icon name="wave" :size="24" /></span>
        <strong>还没有测量数据</strong>
        <p v-if="measureMode === 'sequential'">
          点击上方「播放并测量左声道」和「播放并测量右声道」，完成后这里会显示左右频响曲线对比。
        </p>
        <p v-else>
          点击上方「播放并测量双声道」，完成后这里会显示麦克风左、右输入通道的频响曲线对比。
        </p>
      </div>
      <div v-else class="chart-scroll">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          class="chart-svg"
          :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
          role="img"
          aria-label="左右声道实测频率响应曲线"
        >
          <rect
            :x="MARGIN.left"
            :y="MARGIN.top"
            :width="PLOT_W"
            :height="PLOT_H"
            rx="8"
            class="plot-bg"
          />

          <rect
            v-if="fitRangeGeometry.leftWidth > 0.5"
            :x="MARGIN.left"
            :y="MARGIN.top"
            :width="fitRangeGeometry.leftWidth"
            :height="PLOT_H"
            class="range-shade"
          />
          <rect
            v-if="fitRangeGeometry.rightWidth > 0.5"
            :x="fitRangeGeometry.highX"
            :y="MARGIN.top"
            :width="fitRangeGeometry.rightWidth"
            :height="PLOT_H"
            class="range-shade"
          />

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
              class="axis-label"
              :class="{ zero: tick.value === 0 }"
            >
              {{ tick.label }}
            </text>
          </g>

          <line
            v-for="tick in xMinorTicks"
            :key="`xm-${tick.frequency}`"
            :x1="tick.x"
            :x2="tick.x"
            :y1="MARGIN.top"
            :y2="MARGIN.top + PLOT_H"
            class="grid-v minor"
          />
          <g v-for="tick in xTicks" :key="`x-${tick.frequency}`">
            <line
              :x1="tick.x"
              :x2="tick.x"
              :y1="MARGIN.top"
              :y2="MARGIN.top + PLOT_H"
              class="grid-v"
            />
            <text
              :x="tick.x"
              :y="MARGIN.top + PLOT_H + 19"
              text-anchor="middle"
              class="axis-label x-label"
            >
              {{ tick.label }}
            </text>
          </g>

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
            :y="VIEW_H - 4"
            text-anchor="middle"
            class="axis-title"
          >
            频率（Hz，对数刻度）
          </text>
          <text
            :x="14"
            :y="MARGIN.top + PLOT_H / 2"
            text-anchor="middle"
            class="axis-title"
            :transform="`rotate(-90 14 ${MARGIN.top + PLOT_H / 2})`"
          >
            相对 dB
          </text>

          <line
            v-if="fitRangeGeometry.leftWidth > 0.5"
            :x1="fitRangeGeometry.lowX"
            :x2="fitRangeGeometry.lowX"
            :y1="MARGIN.top"
            :y2="MARGIN.top + PLOT_H"
            class="range-bound"
          />
          <line
            v-if="fitRangeGeometry.rightWidth > 0.5"
            :x1="fitRangeGeometry.highX"
            :x2="fitRangeGeometry.highX"
            :y1="MARGIN.top"
            :y2="MARGIN.top + PLOT_H"
            class="range-bound"
          />
          <text
            v-if="fitRangeGeometry.leftWidth >= 34"
            :x="MARGIN.left + fitRangeGeometry.leftWidth / 2"
            :y="MARGIN.top + 14"
            text-anchor="middle"
            class="range-out-label"
          >
            范围外
          </text>
          <text
            v-if="fitRangeGeometry.rightWidth >= 34"
            :x="fitRangeGeometry.highX + fitRangeGeometry.rightWidth / 2"
            :y="MARGIN.top + 14"
            text-anchor="middle"
            class="range-out-label"
          >
            范围外
          </text>

          <path v-if="targetPath" :d="targetPath" class="trace-target" />
          <path v-if="leftPath" :d="leftPath" class="trace-left" />
          <path v-if="rightPath" :d="rightPath" class="trace-right" />

          <template v-if="measurements.left">
            <circle
              v-for="dot in leftDots"
              :key="`ld-${dot.frequency}`"
              :cx="dot.x"
              :cy="dot.y"
              r="3"
              class="dot-left"
              :class="{ outside: !dot.inRange }"
            />
          </template>
          <template v-if="measurements.right">
            <circle
              v-for="dot in rightDots"
              :key="`rd-${dot.frequency}`"
              :cx="dot.x"
              :cy="dot.y"
              r="3"
              class="dot-right"
              :class="{ outside: !dot.inRange }"
            />
          </template>
        </svg>
        <p v-if="!bothMeasured" class="chart-hint">
          已测量{{ measurements.left ? "左" : "右" }}声道；继续测量另一声道即可生成对比曲线与调整建议。
        </p>
      </div>
    </section>

    <!-- Fit controls and suggestions -->
    <section class="fit-card">
      <div class="fit-head">
        <div>
          <h3>拟合方式与调整建议</h3>
          <p>
            建议只写入 <code>speaker_landscape</code> 等基准调音中 <code>audio-optimizer-bands</code> 的
            <code>gain_left</code> / <code>gain_right</code> 基准值，现有变换规则保持不变并自动基于新基准重新计算。
          </p>
        </div>
      </div>

      <div class="fit-controls">
        <div class="mode-group" role="radiogroup" aria-label="拟合方式">
          <button
            v-for="option in MODE_OPTIONS"
            :key="option.id"
            type="button"
            role="radio"
            class="mode-btn"
            :class="{ active: fitMode === option.id }"
            :aria-checked="fitMode === option.id"
            :title="option.hint"
            @click="fitMode = option.id"
          >
            <strong>{{ option.label }}</strong>
            <span>{{ option.hint }}</span>
          </button>
        </div>

        <div class="range-field">
          <span class="range-label">拟合范围</span>
          <div class="range-inputs">
            <span class="range-input">
              <input
                :value="fitLowText"
                type="number"
                min="20"
                max="20000"
                step="10"
                inputmode="numeric"
                aria-label="拟合范围最低频率（Hz）"
                @input="onFitLowInput"
                @blur="onFitRangeBlur"
              />
            </span>
            <em class="range-sep">–</em>
            <span class="range-input">
              <input
                :value="fitHighText"
                type="number"
                min="20"
                max="20000"
                step="10"
                inputmode="numeric"
                aria-label="拟合范围最高频率（Hz）"
                @input="onFitHighInput"
                @blur="onFitRangeBlur"
              />
            </span>
            <em class="range-unit">Hz</em>
          </div>
          <em class="range-hint">
            默认 200–20000 Hz，范围外频段不变更基准（{{ fitBandCount }}/20 参与拟合）
          </em>
        </div>

        <label class="multiplier-field">
          <span class="multiplier-label">应用倍率</span>
          <span class="multiplier-input">
            <em>×</em>
            <input
              :value="multiplierText"
              type="number"
              min="0.05"
              max="1"
              step="0.05"
              inputmode="decimal"
              aria-label="应用倍率"
              @input="onMultiplierInput"
              @blur="onMultiplierBlur"
            />
          </span>
          <em class="multiplier-hint">
            麦克风与摆位不一定完全准确，默认只应用 50%；重复「测量 → 应用」会逐步逼近目标。
          </em>
        </label>
      </div>

      <div v-if="!bothMeasured" class="fit-empty">
        <Icon name="info" :size="14" />
        <span>测量完左、右声道后，这里会按所选拟合方式生成 20 个频段的调整建议。</span>
      </div>

      <template v-else>
        <div class="fit-summary">
          <span>
            拟合范围 <strong>{{ fitRangeLabel }}</strong>（<strong>{{ fitBandCount }}</strong> / 20 频段） ·
            {{ applied ? "已修改" : "将修改" }}
            <strong>{{ changedKeys.length }}</strong> 个基准字段
          </span>
          <span>
            最大调整 <strong>{{ formatSignedRaw(maxAdjustRaw) }}</strong>（{{ formatSignedDb(maxAdjustRaw) }}）
          </span>
          <span v-if="fitBandCount === 0" class="range-empty-note">
            当前拟合范围不包含任何 DAX 频段，请调整范围
          </span>
          <span v-if="applied" class="applied-note">
            <Icon name="check" :size="12" />
            已应用到基准；可重新测量验证效果
          </span>
        </div>

        <div class="table-wrap">
          <table class="suggestion-table">
            <thead>
              <tr>
                <th>频段</th>
                <th>左实测</th>
                <th>右实测</th>
                <th>L − R</th>
                <th>建议调整（×{{ multiplierLabel }}）</th>
                <th>基准变化</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in suggestionRows"
                :key="row.frequency"
                :class="{ 'out-of-range': !row.inRange }"
              >
                <td class="col-freq">{{ row.frequency }} Hz</td>
                <td class="col-val left">{{ formatDbValue(row.leftDb, 2) }}</td>
                <td class="col-val right">{{ formatDbValue(row.rightDb, 2) }}</td>
                <td
                  class="col-val diff"
                  :class="{ pos: row.diffDb > 0.05, neg: row.diffDb < -0.05 }"
                >
                  {{ formatDbDelta(row.diffDb) }}
                </td>
                <td class="col-adjust">
                  <span v-if="!row.inRange" class="range-out-tag">范围外</span>
                  <template v-else-if="row.leftDeltaRaw === 0 && row.rightDeltaRaw === 0">—</template>
                  <template v-else>
                    <span v-if="row.leftDeltaRaw !== 0" class="adj left">
                      左 {{ formatSignedRaw(row.leftDeltaRaw) }}（{{ formatSignedDb(row.leftDeltaRaw) }}）
                    </span>
                    <span v-if="row.rightDeltaRaw !== 0" class="adj right">
                      右 {{ formatSignedRaw(row.rightDeltaRaw) }}（{{ formatSignedDb(row.rightDeltaRaw) }}）
                    </span>
                  </template>
                </td>
                <td class="col-base">
                  <template v-if="row.newLeft === row.currentLeft && row.newRight === row.currentRight">
                    —
                  </template>
                  <template v-else>
                    <span v-if="row.newLeft !== row.currentLeft" class="base-item left">
                      L {{ row.currentLeft }} → {{ row.newLeft }}
                    </span>
                    <span v-if="row.newRight !== row.currentRight" class="base-item right">
                      R {{ row.currentRight }} → {{ row.newRight }}
                    </span>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="fit-footer">
          <p class="fit-note">
            调整量按原始值（1/16 dB）四舍五入并限制在 ±480 内；倍率越小越保守。拟合范围外的频段不参与拟合，
            基准保持不变；建议在参考音量下测量，应用后重新测量一次确认效果，避免 8–10 kHz
            以上因麦克风位置造成的过拟合。
          </p>
          <button type="button" class="primary-button apply-btn" :disabled="!canApply" @click="applySuggestions">
            <Icon :name="applied ? 'check' : 'wand'" :size="15" />
            {{ applyLabel }}
          </button>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.calibration {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 24px;
}

.cal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.cal-title {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.cal-icon {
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

.cal-title h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  color: var(--text);
  line-height: 1.4;
}

.cal-title p {
  margin: 2px 0 0;
  font-size: 11px;
  line-height: 1.55;
  color: var(--text-muted);
}

.cal-title code,
.fit-head code {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-secondary);
  background: rgba(255, 255, 255, 0.045);
  padding: 1px 4px;
  border-radius: 4px;
}

.cal-head-side {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 3px;
}

.mic-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 107, 129, 0.28);
  background: var(--danger-soft);
  color: #ff9aa9;
  font-size: 10px;
  white-space: nowrap;
}

.mic-status.ok {
  border-color: rgba(110, 231, 168, 0.24);
  background: var(--success-soft);
  color: var(--success);
}

.text-btn {
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  padding: 4px 6px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
}

.text-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text);
}

.text-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cal-banner {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 9px 11px;
  border-radius: 9px;
  font-size: 11px;
  line-height: 1.55;
}

.cal-banner.error {
  border: 1px solid rgba(255, 107, 129, 0.3);
  background: rgba(255, 107, 129, 0.07);
  color: #ffadb9;
}

.cal-banner svg {
  flex: none;
  margin-top: 2px;
}

/* Measurement input mode */
.measure-mode-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
}

.measure-mode-group {
  display: inline-flex;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: rgba(0, 0, 0, 0.18);
}

.measure-mode-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  text-align: left;
  cursor: pointer;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.measure-mode-btn strong {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
}

.measure-mode-btn span {
  font-size: 9px;
  line-height: 1.35;
  color: var(--text-faint);
}

.measure-mode-btn:hover:not(:disabled) {
  background: var(--bg-hover);
}

.measure-mode-btn.active {
  background: rgba(90, 209, 230, 0.09);
  border-color: rgba(90, 209, 230, 0.34);
  box-shadow: 0 0 0 2px rgba(90, 209, 230, 0.06);
}

.measure-mode-btn.active strong {
  color: var(--text);
}

.measure-mode-btn.active span {
  color: var(--text-muted);
}

.measure-mode-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.measure-mode-hint {
  flex: 1 1 260px;
  margin: 0;
  font-size: 10.5px;
  line-height: 1.55;
  color: var(--text-muted);
}

/* Channel cards */
.channel-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  gap: 10px;
}

.channel-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 12px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.channel-card.left.measuring {
  border-color: rgba(90, 209, 230, 0.45);
  box-shadow: 0 0 0 3px rgba(90, 209, 230, 0.08);
}

.channel-card.right.measuring {
  border-color: rgba(245, 184, 92, 0.45);
  box-shadow: 0 0 0 3px rgba(245, 184, 92, 0.08);
}

.channel-card.stereo-card {
  border-color: rgba(90, 209, 230, 0.22);
}

.channel-card.stereo-card.measuring {
  border-color: rgba(90, 209, 230, 0.45);
  box-shadow: 0 0 0 3px rgba(90, 209, 230, 0.08);
}

.channel-card.stereo-card .cc-badge {
  color: #5ad1e6;
  background: rgba(90, 209, 230, 0.08);
  border: 1px solid rgba(90, 209, 230, 0.18);
}

.cc-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cc-badge {
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.channel-card.left .cc-badge {
  color: #5ad1e6;
  background: rgba(90, 209, 230, 0.08);
  border: 1px solid rgba(90, 209, 230, 0.18);
}

.channel-card.right .cc-badge {
  color: #f5b85c;
  background: rgba(245, 184, 92, 0.08);
  border: 1px solid rgba(245, 184, 92, 0.18);
}

.cc-title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.3;
}

.cc-title strong {
  font-size: 12.5px;
  font-weight: 650;
  color: var(--text);
}

.cc-title span {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  color: var(--text-faint);
}

.cc-state {
  flex: none;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.03);
  color: var(--text-faint);
  font-size: 10px;
  white-space: nowrap;
}

.cc-state.active {
  color: var(--accent);
  border-color: rgba(90, 209, 230, 0.28);
  background: rgba(90, 209, 230, 0.07);
}

.cc-state.done {
  color: var(--success);
  border-color: rgba(110, 231, 168, 0.24);
  background: var(--success-soft);
}

.cc-state.weak {
  color: var(--delta);
  border-color: rgba(245, 184, 92, 0.28);
  background: var(--delta-soft);
}

.cc-desc {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.55;
  color: var(--text-muted);
}

.cc-progress {
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  overflow: hidden;
}

.cc-progress span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #5ad1e6, #8b9cff);
  transition: width 0.1s linear;
}

.channel-card.right .cc-progress span {
  background: linear-gradient(90deg, #f5b85c, #ff8a6b);
}

.cc-result {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 7px;
  padding: 5px 8px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.025);
  font-size: 10px;
  color: var(--text-faint);
}

.cc-result strong {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-secondary);
}

.cc-result em {
  font-style: normal;
  color: var(--delta);
}

.cc-error {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 0;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--danger);
}

.cc-error svg {
  flex: none;
  margin-top: 2px;
}

.cc-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: auto;
  flex-wrap: wrap;
}

.cc-actions .primary-button,
.cc-actions .ghost-button {
  height: 32px;
  font-size: 11.5px;
  padding: 0 11px;
}

.cal-tips {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.018);
  color: var(--text-faint);
}

.cal-tips > span {
  flex: none;
  display: inline-flex;
  margin-top: 1px;
  color: var(--accent);
  opacity: 0.8;
}

.cal-tips p {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.6;
  color: var(--text-muted);
}

/* Shared cards */
.chart-card,
.fit-card {
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  background: var(--bg-panel);
  overflow: hidden;
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.025) inset;
}

.chart-head,
.fit-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 13px;
  border-bottom: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.012);
}

.chart-head h3,
.fit-head h3 {
  margin: 0;
  font-size: 12.5px;
  font-weight: 650;
  color: var(--text);
}

.chart-head p,
.fit-head p {
  margin: 2px 0 0;
  font-size: 10.5px;
  line-height: 1.55;
  color: var(--text-muted);
}

.chart-legend {
  flex: none;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
  padding-top: 2px;
  font-size: 10px;
  color: var(--text-muted);
}

.lg {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.lg .sample {
  display: inline-block;
  width: 18px;
  height: 0;
  border-top: 2px solid;
}

.lg .sample.left {
  border-color: #5ad1e6;
}

.lg .sample.right {
  border-color: #f5b85c;
}

.lg .sample.target {
  border-color: #6ee7a8;
  border-top-style: dashed;
}

.chart-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 40px 20px;
  text-align: center;
}

.empty-icon {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(90, 209, 230, 0.08);
  border: 1px solid rgba(90, 209, 230, 0.16);
  color: var(--accent);
  margin-bottom: 2px;
}

.chart-empty strong {
  font-size: 12.5px;
  color: var(--text);
}

.chart-empty p {
  margin: 0;
  max-width: 430px;
  font-size: 11px;
  line-height: 1.65;
  color: var(--text-muted);
}

.chart-scroll {
  padding: 8px 10px 6px;
  overflow-x: auto;
}

.chart-svg {
  display: block;
  width: 100%;
  min-width: 640px;
  height: auto;
  user-select: none;
}

.plot-bg {
  fill: rgba(5, 9, 15, 0.55);
  stroke: rgba(255, 255, 255, 0.045);
  stroke-width: 1;
}

.range-shade {
  fill: rgba(3, 6, 10, 0.55);
  pointer-events: none;
}

.range-bound {
  stroke: rgba(90, 209, 230, 0.35);
  stroke-width: 1;
  stroke-dasharray: 3 3;
  pointer-events: none;
}

.range-out-label {
  fill: var(--text-faint);
  font-family: var(--font-sans);
  font-size: 9.5px;
  letter-spacing: 0.06em;
  pointer-events: none;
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
  font-size: 10px;
}

.trace-left,
.trace-right,
.trace-target {
  fill: none;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.trace-left {
  stroke: #5ad1e6;
  stroke-width: 2;
}

.trace-right {
  stroke: #f5b85c;
  stroke-width: 2;
}

.trace-target {
  stroke: #6ee7a8;
  stroke-width: 1.5;
  stroke-dasharray: 5 5;
  opacity: 0.85;
}

.dot-left {
  fill: #5ad1e6;
  stroke: #0a0f16;
  stroke-width: 1.2;
}

.dot-right {
  fill: #f5b85c;
  stroke: #0a0f16;
  stroke-width: 1.2;
}

.dot-left.outside,
.dot-right.outside {
  opacity: 0.4;
}

.chart-hint {
  margin: 4px 2px 4px;
  font-size: 10.5px;
  color: var(--delta);
}

/* Fit controls */
.fit-controls {
  display: flex;
  align-items: stretch;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 13px 12px;
  border-bottom: 1px solid var(--border);
}

.mode-group {
  flex: 1 1 380px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 6px;
}

.mode-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 7px 9px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.018);
  color: var(--text-secondary);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    color 0.15s ease;
}

.mode-btn strong {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text);
}

.mode-btn span {
  font-size: 9.5px;
  line-height: 1.45;
  color: var(--text-faint);
}

.mode-btn:hover {
  border-color: var(--border-strong);
}

.mode-btn.active {
  border-color: rgba(90, 209, 230, 0.42);
  background: rgba(90, 209, 230, 0.08);
  box-shadow: 0 0 0 2px rgba(90, 209, 230, 0.08);
}

.mode-btn.active span {
  color: var(--text-muted);
}

.range-field {
  flex: 0 1 252px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 9px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.018);
}

.range-label {
  font-size: 10.5px;
  font-weight: 550;
  color: var(--text-secondary);
}

.range-inputs {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 30px;
}

.range-input {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  height: 100%;
  padding: 0 6px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--bg-input);
}

.range-input:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.range-input input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.range-sep,
.range-unit {
  flex: none;
  font-style: normal;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-faint);
}

.range-hint {
  font-style: normal;
  font-size: 9.5px;
  line-height: 1.5;
  color: var(--text-faint);
}

.multiplier-field {
  flex: 0 1 235px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 9px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.018);
}

.multiplier-label {
  font-size: 10.5px;
  font-weight: 550;
  color: var(--text-secondary);
}

.multiplier-input {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 7px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--bg-input);
}

.multiplier-input:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.multiplier-input em {
  font-style: normal;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-faint);
}

.multiplier-input input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
}

.multiplier-hint {
  font-style: normal;
  font-size: 9.5px;
  line-height: 1.5;
  color: var(--text-faint);
}

.fit-empty {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 14px 13px;
  font-size: 11px;
  color: var(--text-muted);
}

.fit-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 14px;
  padding: 9px 13px;
  border-bottom: 1px solid var(--border);
  font-size: 10.5px;
  color: var(--text-muted);
}

.fit-summary strong {
  font-family: var(--font-mono);
  font-weight: 600;
  color: var(--text);
}

.applied-note {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--success);
}

.range-empty-note {
  color: var(--delta);
}

.table-wrap {
  max-height: 340px;
  overflow: auto;
}

.suggestion-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 10.5px;
}

.suggestion-table th {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 7px 9px;
  text-align: right;
  font-weight: 550;
  font-size: 9.5px;
  color: var(--text-faint);
  background: #141925;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}

.suggestion-table th:first-child,
.suggestion-table td:first-child {
  text-align: left;
  padding-left: 13px;
}

.suggestion-table td {
  padding: 6px 9px;
  text-align: right;
  border-bottom: 1px solid rgba(255, 255, 255, 0.04);
  vertical-align: middle;
  color: var(--text-muted);
  white-space: nowrap;
}

.suggestion-table tr:last-child td {
  border-bottom: 0;
}

.suggestion-table tbody tr:hover td {
  background: rgba(255, 255, 255, 0.022);
}

.suggestion-table tbody tr.out-of-range .col-freq,
.suggestion-table tbody tr.out-of-range .col-val {
  opacity: 0.5;
}

.range-out-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.03);
  color: var(--text-faint);
  font-size: 9.5px;
}

.col-freq {
  font-family: var(--font-mono);
  font-weight: 600;
  color: var(--text) !important;
}

.col-val {
  font-family: var(--font-mono);
}

.col-val.left {
  color: #7ddcec !important;
}

.col-val.right {
  color: #f5c47c !important;
}

.col-val.diff.pos {
  color: var(--success) !important;
}

.col-val.diff.neg {
  color: #ff9caa !important;
}

.col-adjust,
.col-base {
  text-align: left !important;
  padding-left: 12px !important;
  white-space: normal !important;
}

.adj,
.base-item {
  display: inline-flex;
  align-items: center;
  margin-right: 8px;
  font-family: var(--font-mono);
  font-size: 10px;
  white-space: nowrap;
}

.adj.left,
.base-item.left {
  color: #7ddcec;
}

.adj.right,
.base-item.right {
  color: #f5c47c;
}

.fit-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 13px;
  border-top: 1px solid var(--border);
  background: rgba(0, 0, 0, 0.12);
}

.fit-note {
  flex: 1 1 300px;
  margin: 0;
  font-size: 10px;
  line-height: 1.55;
  color: var(--text-faint);
}

.apply-btn {
  flex: none;
  height: 34px;
}

@media (max-width: 1260px) {
  .cal-head-side {
    padding-top: 0;
  }
}
</style>
