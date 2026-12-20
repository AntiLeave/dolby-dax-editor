/**
 * Pure math helpers for the frequency response chart.
 * Kept separate from the Vue component so the log-frequency scale and
 * dB axis ticks can be unit tested.
 */

export const CHART_FREQ_MIN = 20;
export const CHART_FREQ_MAX = 20000;

/**
 * Maps a frequency to a 0..1 position on a logarithmic frequency axis.
 * Frequencies outside [fMin, fMax] are clamped to the axis edges.
 */
export function logFrequencyPosition(
  frequency: number,
  fMin = CHART_FREQ_MIN,
  fMax = CHART_FREQ_MAX,
): number {
  if (!(frequency > 0) || !(fMin > 0) || !(fMax > fMin)) return 0;
  const ratio = (Math.log10(frequency) - Math.log10(fMin)) / (Math.log10(fMax) - Math.log10(fMin));
  return Math.min(1, Math.max(0, ratio));
}

export interface DbDomain {
  min: number;
  max: number;
  step: number;
  ticks: number[];
}

/** Rounds to a "nice" 1 / 2 / 2.5 / 5 / 10 step. */
function niceStep(target: number): number {
  if (!(target > 0)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const normalized = target / magnitude;
  const niceNormalized =
    normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10;
  return Math.max(1, niceNormalized * magnitude);
}

/**
 * Builds a padded, zero-containing dB axis domain with nice tick intervals.
 * `values` are the plotted dB values across all levels/channels.
 */
export function buildDbDomain(values: number[]): DbDomain {
  const finite = values.filter((value) => Number.isFinite(value));
  const list = finite.length > 0 ? finite : [0];
  const dataMin = Math.min(0, ...list);
  const dataMax = Math.max(0, ...list);
  const span = Math.max(dataMax - dataMin, 2);
  const step = niceStep(span / 5);

  let min = Math.floor((dataMin - span * 0.08) / step) * step;
  let max = Math.ceil((dataMax + span * 0.08) / step) * step;
  if (min > 0) min = 0;
  if (max < 0) max = 0;
  if (max - min < step * 2) {
    max += step;
    min -= step;
  }

  const ticks: number[] = [];
  const count = Math.round((max - min) / step);
  for (let index = 0; index <= count; index++) {
    ticks.push(Number((min + index * step).toFixed(4)));
  }
  return { min, max, step, ticks };
}

/** Nice log-axis ticks: 1-2-5 per decade plus selected minor ticks. */
export function buildFrequencyTicks(fMin = CHART_FREQ_MIN, fMax = CHART_FREQ_MAX): number[] {
  const major = [1, 2, 5];
  const minor = [1.5, 3, 4, 6, 7, 8, 9];
  const ticks: number[] = [];
  const startDecade = Math.floor(Math.log10(fMin));
  const endDecade = Math.ceil(Math.log10(fMax));
  for (let decade = startDecade; decade <= endDecade; decade++) {
    const base = 10 ** decade;
    for (const m of [...major, ...minor]) {
      const value = m * base;
      if (value >= fMin - 1e-9 && value <= fMax + 1e-9) ticks.push(Number(value.toPrecision(6)));
    }
  }
  return ticks.sort((a, b) => a - b);
}

export function isMajorFrequencyTick(frequency: number): boolean {
  if (!(frequency > 0)) return false;
  const normalized = frequency / 10 ** Math.floor(Math.log10(frequency));
  return Math.abs(normalized - 1) < 1e-6 || Math.abs(normalized - 2) < 1e-6 || Math.abs(normalized - 5) < 1e-6;
}

export function formatFrequencyTick(frequency: number): string {
  if (frequency >= 1000) {
    const value = frequency / 1000;
    return `${Number.isInteger(value) ? value : value.toFixed(1)}k`;
  }
  return String(frequency);
}

export function formatDbValue(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const fixed = Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value;
  const sign = fixed > 0 ? "+" : "";
  return `${sign}${fixed.toFixed(digits)} dB`;
}
