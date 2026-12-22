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

export type FitMode = "left-to-right" | "right-to-left" | "average";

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

export interface CalibrationSuggestion {
  frequency: number;
  leftDb: number;
  rightDb: number;
  /** leftDb - rightDb */
  diffDb: number;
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

/** Extracts dB values at the 20 DAX band frequencies. */
export function extractBandLevels(
  dbBins: ArrayLike<number>,
  sampleRate: number,
  fftSize: number,
  frequencies: number[] = CALIBRATION_FREQUENCIES,
): number[] {
  return frequencies.map((frequency) =>
    averagePowerAtFrequency(dbBins, frequency, sampleRate, fftSize),
  );
}

/** Builds a smoothed log-spaced spectrum (20 Hz – 20 kHz) for charting. */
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
      db: averagePowerAtFrequency(dbBins, frequency, sampleRate, fftSize),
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
): CalibrationSuggestion[] {
  const safeMultiplier = Number.isFinite(multiplier) ? Math.max(0, multiplier) : DEFAULT_APPLY_MULTIPLIER;
  return CALIBRATION_FREQUENCIES.map((frequency, index) => {
    const leftDb = leftBands[index] ?? 0;
    const rightDb = rightBands[index] ?? 0;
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
      leftCorrectionDb,
      rightCorrectionDb,
      leftDeltaRaw: roundRaw(leftCorrectionDb * 16 * safeMultiplier),
      rightDeltaRaw: roundRaw(rightCorrectionDb * 16 * safeMultiplier),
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
    const nextLeft = suggestion
      ? clamp(currentLeft + suggestion.leftDeltaRaw, -OPTIMIZER_GAIN_LIMIT, OPTIMIZER_GAIN_LIMIT)
      : currentLeft;
    const nextRight = suggestion
      ? clamp(currentRight + suggestion.rightDeltaRaw, -OPTIMIZER_GAIN_LIMIT, OPTIMIZER_GAIN_LIMIT)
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
