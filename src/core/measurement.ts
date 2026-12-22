import type { FieldDef } from "./dax.ts";

/**
 * Pure math for the stereo channel calibration page: turning microphone FFT
 * frames into 20-band levels, comparing left/right channels and producing
 * `audio-optimizer-bands` gain corrections.
 */

export const CALIBRATION_FREQUENCIES = [
  47, 141, 234, 328, 469, 656, 844, 1031, 1313, 1688, 2250, 3000, 3750, 4688, 5813, 7125, 9000,
  11250, 13875, 19688,
];

/** audio-optimizer-bands hard clamp from the reverse-engineering handbook. */
export const OPTIMIZER_GAIN_LIMIT = 480;

/** Default safety factor for applying measured corrections (mic/position inaccuracy). */
export const DEFAULT_APPLY_MULTIPLIER = 0.5;

export type ChannelId = "left" | "right";

/** Measurement output: one channel for stereo calibration, or both for overall tuning. */
export type MeasurementOutput = ChannelId | "both";

export type FitMode = "left-to-right" | "right-to-left" | "average";

export type TargetCurveId = "flat" | "harman" | "custom";

export const CALIBRATION_ANCHOR_FREQUENCY = 1031;

export interface SpectrumPoint {
  frequency: number;
  db: number;
}

export interface MeasuredChannelData {
  /** dBFS at each of the 20 DAX audio-optimizer band frequencies. */
  bands: number[];
  /** Smoothed log-frequency spectrum (20 Hz – 20 kHz) for the chart. */
  spectrum: SpectrumPoint[];
  /** Average dBFS around 300–4000 Hz; used to detect a too-weak measurement. */
  referenceLevel: number;
}

export interface FitRange {
  lowHz: number;
  highHz: number;
}

export const FIT_RANGE_MIN = 20;
export const FIT_RANGE_MAX = 20000;
export const DEFAULT_FIT_RANGE: FitRange = { lowHz: 200, highHz: 20000 };

export interface CalibrationSuggestion {
  frequency: number;
  leftDb: number;
  rightDb: number;
  /** leftDb - rightDb */
  diffDb: number;
  /** Whether this band is inside the active fit range. */
  inRange: boolean;
  /** Correction before applying the safety multiplier (dB). */
  leftCorrectionDb: number;
  rightCorrectionDb: number;
  /** Correction after multiplier and rounding, in raw 1/16 dB units. */
  leftDeltaRaw: number;
  rightDeltaRaw: number;
}

export interface CalibrationBand {
  frequency: number;
  gainLeft: FieldDef;
  gainRight: FieldDef;
}

export interface AppliedCalibrationPlan {
  updates: Record<string, string>;
  newLeft: number[];
  newRight: number[];
}

export interface TargetSuggestion {
  frequency: number;
  targetDb: number;
  measuredDb: number;
  /** Whether this band is inside the active fit range. */
  inRange: boolean;
  /** targetDb - measuredDb (positive means the band needs a boost). */
  correctionDb: number;
  /** Correction after multiplier and rounding, in raw 1/16 dB units. */
  deltaRaw: number;
}

/** Clamps the fit range into 20–20000 Hz and keeps lowHz <= highHz. */
export function normalizeFitRange(lowHz: number, highHz: number): FitRange {
  const low = clamp(
    Number.isFinite(lowHz) ? lowHz : DEFAULT_FIT_RANGE.lowHz,
    FIT_RANGE_MIN,
    FIT_RANGE_MAX,
  );
  const high = clamp(
    Number.isFinite(highHz) ? highHz : DEFAULT_FIT_RANGE.highHz,
    FIT_RANGE_MIN,
    FIT_RANGE_MAX,
  );
  return low <= high ? { lowHz: low, highHz: high } : { lowHz: high, highHz: low };
}

export function isFrequencyInFitRange(frequency: number, range: FitRange): boolean {
  return frequency >= range.lowHz && frequency <= range.highHz;
}

export function countBandsInFitRange(
  frequencies: number[],
  range: FitRange = DEFAULT_FIT_RANGE,
): number {
  let count = 0;
  for (const frequency of frequencies) {
    if (isFrequencyInFitRange(frequency, range)) count++;
  }
  return count;
}

export interface TargetCurvePreset {
  id: "flat" | "harman";
  label: string;
  short: string;
  description: string;
  /** 20 target values in dB, relative to 1 kHz (1031 Hz band = 0 dB). */
  bands: number[];
}

/** Built-in target curves for overall speaker calibration. */
export const TARGET_CURVES: Record<"flat" | "harman", TargetCurvePreset> = {
  flat: {
    id: "flat",
    label: "平直曲线",
    short: "Flat",
    description: "所有频段目标 0 dB，追求平直响应",
    bands: CALIBRATION_FREQUENCIES.map(() => 0),
  },
  harman: {
    id: "harman",
    label: "哈曼曲线",
    short: "Harman",
    description: "低频抬升、中频平直、高频缓降（相对 1 kHz，Harman 风格）",
    bands: [5, 4.5, 3.8, 3, 2.2, 1.4, 0.7, 0, -0.3, -0.8, -1.1, -1.5, -1.9, -2.3, -2.7, -3.1, -3.5, -4, -4.5, -5],
  },
};

const MIN_DB = -160;
const REFERENCE_F_MIN = 300;
const REFERENCE_F_MAX = 4000;

function powerFromDb(db: number): number {
  if (!Number.isFinite(db) || db <= MIN_DB) return 0;
  return 10 ** (db / 10);
}

function dbFromPower(power: number): number {
  if (!(power > 0)) return MIN_DB;
  return 10 * Math.log10(power);
}

function roundRaw(value: number): number {
  const rounded = Math.round(value);
  return rounded === 0 ? 0 : rounded;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Average FFT bin power within a fractional-octave window around `frequency`.
 * `dbBins` holds dB values per FFT bin (`dbBins[0]` = DC).
 */
export function averagePowerAtFrequency(
  dbBins: ArrayLike<number>,
  frequency: number,
  sampleRate: number,
  fftSize: number,
  bandwidthOctaves = 1 / 6,
): number {
  if (!(frequency > 0) || !(sampleRate > 0) || !(fftSize > 0)) return MIN_DB;
  const binHz = sampleRate / fftSize;
  const maxBin = Math.min(dbBins.length - 1, Math.floor(fftSize / 2));
  if (maxBin < 0) return MIN_DB;

  const factor = 2 ** (bandwidthOctaves / 2);
  const low = frequency / factor;
  const high = frequency * factor;
  let start = Math.max(1, Math.floor(low / binHz));
  let end = Math.min(maxBin, Math.ceil(high / binHz));
  if (!(end >= start)) {
    const nearest = clamp(Math.round(frequency / binHz), 1, Math.max(1, maxBin));
    start = nearest;
    end = nearest;
  }

  let sum = 0;
  let count = 0;
  for (let bin = start; bin <= end; bin++) {
    sum += powerFromDb(dbBins[bin]);
    count++;
  }
  return dbFromPower(count > 0 ? sum / count : 0);
}

/**
 * Pink-noise-compensated fractional-octave level around `frequency`.
 *
 * The calibration playback uses pink noise (equal power per octave), whose
 * per-bin PSD falls 3 dB/octave. Averaging bin power in a fractional-octave
 * window therefore still carries that tilt; adding +10·log10(f / 1 kHz)
 * removes it so an ideal flat system reads as a flat line, matching the RTA
 * (real-time analyzer) view used by audio measurement software.
 */
export function pinkCompensatedLevelAtFrequency(
  dbBins: ArrayLike<number>,
  frequency: number,
  sampleRate: number,
  fftSize: number,
  bandwidthOctaves = 1 / 6,
): number {
  const average = averagePowerAtFrequency(
    dbBins,
    frequency,
    sampleRate,
    fftSize,
    bandwidthOctaves,
  );
  if (!Number.isFinite(average) || average <= MIN_DB || !(frequency > 0)) return MIN_DB;
  return average + 10 * Math.log10(frequency / CALIBRATION_ANCHOR_FREQUENCY);
}

/** Extracts pink-compensated dB values at the 20 DAX band frequencies. */
export function extractBandLevels(
  dbBins: ArrayLike<number>,
  sampleRate: number,
  fftSize: number,
  frequencies: number[] = CALIBRATION_FREQUENCIES,
): number[] {
  return frequencies.map((frequency) =>
    pinkCompensatedLevelAtFrequency(dbBins, frequency, sampleRate, fftSize),
  );
}

/**
 * Builds a smoothed, pink-compensated log-spaced spectrum (20 Hz – 20 kHz)
 * for charting.
 */
export function buildLogSpectrum(
  dbBins: ArrayLike<number>,
  sampleRate: number,
  fftSize: number,
  points = 110,
  fMin = 20,
  fMax = 20000,
): SpectrumPoint[] {
  const count = Math.max(2, Math.round(points));
  const out: SpectrumPoint[] = [];
  for (let index = 0; index < count; index++) {
    const ratio = index / (count - 1);
    const frequency = fMin * (fMax / fMin) ** ratio;
    out.push({
      frequency,
      db: pinkCompensatedLevelAtFrequency(dbBins, frequency, sampleRate, fftSize),
    });
  }
  return out;
}

export function referenceAverageLevel(bands: number[]): number {
  const values: number[] = [];
  CALIBRATION_FREQUENCIES.forEach((frequency, index) => {
    if (frequency >= REFERENCE_F_MIN && frequency <= REFERENCE_F_MAX) {
      const value = bands[index];
      if (Number.isFinite(value)) values.push(value);
    }
  });
  if (values.length === 0) {
    const finite = bands.filter((value) => Number.isFinite(value));
    return finite.length > 0 ? finite.reduce((a, b) => a + b, 0) / finite.length : MIN_DB;
  }
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function buildMeasuredChannelData(
  dbBins: ArrayLike<number>,
  sampleRate: number,
  fftSize: number,
): MeasuredChannelData {
  const bands = extractBandLevels(dbBins, sampleRate, fftSize);
  return {
    bands,
    spectrum: buildLogSpectrum(dbBins, sampleRate, fftSize),
    referenceLevel: referenceAverageLevel(bands),
  };
}

/**
 * Common offset subtracted from both channels so the chart is relative to the
 * mid-band average while still preserving the L/R level difference.
 */
export function commonReferenceOffset(
  leftBands: number[] | null,
  rightBands: number[] | null,
): number {
  const values: number[] = [];
  const indices: number[] = [];
  CALIBRATION_FREQUENCIES.forEach((frequency, index) => {
    if (frequency >= REFERENCE_F_MIN && frequency <= REFERENCE_F_MAX) indices.push(index);
  });
  for (const bands of [leftBands, rightBands]) {
    if (!bands) continue;
    for (const index of indices) {
      const value = bands[index];
      if (Number.isFinite(value)) values.push(value);
    }
  }
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function normalizeBands(bands: number[] | null, offset: number): number[] | null {
  return bands ? bands.map((value) => value - offset) : null;
}

export function normalizeSpectrum(
  spectrum: SpectrumPoint[] | null,
  offset: number,
): SpectrumPoint[] {
  return spectrum ? spectrum.map((point) => ({ frequency: point.frequency, db: point.db - offset })) : [];
}

/**
 * Normalizes a measured response to the 1 kHz anchor band (1031 Hz = 0 dB) so
 * it can be compared against target curves defined relative to 1 kHz.
 */
export function normalizeToAnchor(
  bands: number[] | null,
  spectrum: SpectrumPoint[] | null,
): { bands: number[] | null; spectrum: SpectrumPoint[]; offset: number } {
  if (!bands) return { bands: null, spectrum: [], offset: 0 };
  const anchorIndex = CALIBRATION_FREQUENCIES.indexOf(CALIBRATION_ANCHOR_FREQUENCY);
  const anchor = bands[anchorIndex >= 0 ? anchorIndex : 0];
  const offset = Number.isFinite(anchor) ? anchor : 0;
  return {
    bands: bands.map((value) => value - offset),
    spectrum: spectrum ? spectrum.map((point) => ({ frequency: point.frequency, db: point.db - offset })) : [],
    offset,
  };
}

/**
 * Piecewise-linear interpolation over a table (frequencies sorted ascending),
 * linear in log-frequency and clamped at both ends.
 */
export function interpolateLogTable(
  frequencies: number[],
  values: number[],
  targets: number[],
): number[] {
  if (frequencies.length === 0 || values.length === 0) return targets.map(() => 0);
  const count = Math.min(frequencies.length, values.length);
  const logFreqs: number[] = [];
  for (let index = 0; index < count; index++) {
    logFreqs.push(Math.log10(Math.max(frequencies[index], 1e-6)));
  }
  return targets.map((target) => {
    const logTarget = Math.log10(Math.max(target, 1e-6));
    if (logTarget <= logFreqs[0]) return values[0];
    if (logTarget >= logFreqs[count - 1]) return values[count - 1];
    for (let index = 1; index < count; index++) {
      if (logTarget <= logFreqs[index]) {
        const span = logFreqs[index] - logFreqs[index - 1];
        const ratio = span === 0 ? 0 : (logTarget - logFreqs[index - 1]) / span;
        return values[index - 1] + (values[index] - values[index - 1]) * ratio;
      }
    }
    return values[count - 1];
  });
}

/**
 * Computes per-band corrections for the chosen fit mode.
 *
 * - left-to-right: treat right as target, correct left only
 * - right-to-left: treat left as target, correct right only
 * - average: move both channels half-way toward their mean
 */
export function buildSuggestions(
  leftBands: number[],
  rightBands: number[],
  mode: FitMode,
  multiplier: number,
  range: FitRange = DEFAULT_FIT_RANGE,
): CalibrationSuggestion[] {
  const safeMultiplier = Number.isFinite(multiplier) ? Math.max(0, multiplier) : DEFAULT_APPLY_MULTIPLIER;
  return CALIBRATION_FREQUENCIES.map((frequency, index) => {
    const leftDb = leftBands[index] ?? 0;
    const rightDb = rightBands[index] ?? 0;
    const inRange = isFrequencyInFitRange(frequency, range);
    let leftCorrectionDb = 0;
    let rightCorrectionDb = 0;
    if (mode === "left-to-right") {
      leftCorrectionDb = rightDb - leftDb;
    } else if (mode === "right-to-left") {
      rightCorrectionDb = leftDb - rightDb;
    } else {
      const average = (leftDb + rightDb) / 2;
      leftCorrectionDb = average - leftDb;
      rightCorrectionDb = average - rightDb;
    }
    return {
      frequency,
      leftDb,
      rightDb,
      diffDb: leftDb - rightDb,
      inRange,
      leftCorrectionDb,
      rightCorrectionDb,
      leftDeltaRaw: inRange ? roundRaw(leftCorrectionDb * 16 * safeMultiplier) : 0,
      rightDeltaRaw: inRange ? roundRaw(rightCorrectionDb * 16 * safeMultiplier) : 0,
    };
  });
}

/**
 * Computes per-band corrections that move the overall measured response toward
 * a target curve. The correction is scaled by the safety multiplier.
 */
export function buildTargetSuggestions(
  measuredBands: number[],
  targetBands: number[],
  multiplier: number,
  range: FitRange = DEFAULT_FIT_RANGE,
): TargetSuggestion[] {
  const safeMultiplier = Number.isFinite(multiplier) ? Math.max(0, multiplier) : DEFAULT_APPLY_MULTIPLIER;
  return CALIBRATION_FREQUENCIES.map((frequency, index) => {
    const targetDb = targetBands[index] ?? 0;
    const measuredDb = measuredBands[index] ?? 0;
    const correctionDb = targetDb - measuredDb;
    const inRange = isFrequencyInFitRange(frequency, range);
    return {
      frequency,
      targetDb,
      measuredDb,
      inRange,
      correctionDb,
      deltaRaw: inRange ? roundRaw(correctionDb * 16 * safeMultiplier) : 0,
    };
  });
}

export function getCurrentBaseRaw(field: FieldDef, baseValues: Record<string, string>): number {
  const raw = baseValues[field.key];
  const parsed = raw !== undefined ? Number(raw.trim()) : Number.NaN;
  if (Number.isFinite(parsed)) return Math.round(parsed);
  const fallback = Number(field.original.trim());
  return Number.isFinite(fallback) ? Math.round(fallback) : 0;
}

/**
 * Adds the suggested (already multiplier-scaled) raw deltas to the current
 * `audio-optimizer-bands` base gains, clamping to the documented ±480 range.
 */
export function applyCalibrationPlan(
  suggestions: CalibrationSuggestion[],
  bands: CalibrationBand[],
  baseValues: Record<string, string>,
): AppliedCalibrationPlan {
  const byFrequency = new Map(suggestions.map((suggestion) => [suggestion.frequency, suggestion]));
  const updates: Record<string, string> = {};
  const newLeft: number[] = [];
  const newRight: number[] = [];

  for (const band of bands) {
    const currentLeft = getCurrentBaseRaw(band.gainLeft, baseValues);
    const currentRight = getCurrentBaseRaw(band.gainRight, baseValues);
    const suggestion = byFrequency.get(band.frequency);
    const nextLeft =
      suggestion && suggestion.inRange
        ? clamp(currentLeft + suggestion.leftDeltaRaw, -OPTIMIZER_GAIN_LIMIT, OPTIMIZER_GAIN_LIMIT)
        : currentLeft;
    const nextRight =
      suggestion && suggestion.inRange
        ? clamp(currentRight + suggestion.rightDeltaRaw, -OPTIMIZER_GAIN_LIMIT, OPTIMIZER_GAIN_LIMIT)
        : currentRight;
    newLeft.push(nextLeft);
    newRight.push(nextRight);
    if (nextLeft !== currentLeft) updates[band.gainLeft.key] = String(nextLeft);
    if (nextRight !== currentRight) updates[band.gainRight.key] = String(nextRight);
  }

  return { updates, newLeft, newRight };
}

/**
 * Adds the same suggested delta to both channels' base gains for each band
 * (preserving the existing L/R balance while fitting the overall curve).
 */
export function applyTargetPlan(
  suggestions: TargetSuggestion[],
  bands: CalibrationBand[],
  baseValues: Record<string, string>,
): AppliedCalibrationPlan {
  const byFrequency = new Map(suggestions.map((suggestion) => [suggestion.frequency, suggestion]));
  const updates: Record<string, string> = {};
  const newLeft: number[] = [];
  const newRight: number[] = [];

  for (const band of bands) {
    const currentLeft = getCurrentBaseRaw(band.gainLeft, baseValues);
    const currentRight = getCurrentBaseRaw(band.gainRight, baseValues);
    const suggestion = byFrequency.get(band.frequency);
    const nextLeft =
      suggestion && suggestion.inRange
        ? clamp(currentLeft + suggestion.deltaRaw, -OPTIMIZER_GAIN_LIMIT, OPTIMIZER_GAIN_LIMIT)
        : currentLeft;
    const nextRight =
      suggestion && suggestion.inRange
        ? clamp(currentRight + suggestion.deltaRaw, -OPTIMIZER_GAIN_LIMIT, OPTIMIZER_GAIN_LIMIT)
        : currentRight;
    newLeft.push(nextLeft);
    newRight.push(nextRight);
    if (nextLeft !== currentLeft) updates[band.gainLeft.key] = String(nextLeft);
    if (nextRight !== currentRight) updates[band.gainRight.key] = String(nextRight);
  }

  return { updates, newLeft, newRight };
}

export function formatSignedRaw(raw: number): string {
  if (raw > 0) return `+${raw}`;
  return String(raw);
}

export function formatSignedDb(raw: number): string {
  const db = raw / 16;
  const fixed = Math.abs(db) < 0.005 ? 0 : db;
  const sign = fixed > 0 ? "+" : "";
  return `${sign}${fixed.toFixed(2)} dB`;
}
