import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import {
  cloneDocument,
  elementChildren,
  findRootElement,
  getAttr,
  parseXml,
  serializeXml,
} from "../src/core/xml.ts";
import {
  LEVELS,
  RULE_EXAMPLES,
  analyzeDocument,
  collectDraftIssues,
  createInitialDraft,
  evaluateFields,
  generateDaxDocument,
  parseRuleInput,
  previewRuleValue,
  renderDeviceId,
  resolveBatchScope,
  resolveElementPath,
  validateDeviceTemplate,
  type DocumentAnalysis,
  type TuningDraft,
} from "../src/core/dax.ts";
import {
  checkRangeViolation,
  fieldValueConversion,
  formatConvertedValue,
  getFieldDisplayMeta,
  getVectorDetails,
} from "../src/core/units.ts";
import {
  CHART_FREQ_MAX,
  CHART_FREQ_MIN,
  buildDbDomain,
  buildFrequencyTicks,
  formatDbValue,
  formatFrequencyTick,
  isMajorFrequencyTick,
  logFrequencyPosition,
} from "../src/core/chart.ts";
import {
  CALIBRATION_FREQUENCIES,
  DEFAULT_FIT_RANGE,
  FIT_RANGE_MAX,
  FIT_RANGE_MIN,
  TARGET_CURVES,
  applyCalibrationPlan,
  applyTargetPlan,
  averagePowerAtFrequency,
  buildLogSpectrum,
  buildMeasuredChannelData,
  buildSuggestions,
  buildTargetSuggestions,
  commonReferenceOffset,
  countBandsInFitRange,
  extractBandLevels,
  formatSignedDb,
  formatSignedRaw,
  getCurrentBaseRaw,
  interpolateLogTable,
  isFrequencyInFitRange,
  normalizeBands,
  normalizeFitRange,
  normalizeToAnchor,
  type CalibrationBand,
  type CalibrationSuggestion,
  type FitRange,
  type TargetSuggestion,
} from "../src/core/measurement.ts";
import { cloneDraft, stableDraftsSnapshot } from "../src/core/snapshot.ts";
import {
  EDITOR_META_PREFIX,
  applyEditorMeta,
  countMetaRules,
  decodeEditorMeta,
  encodeEditorMeta,
  extractEditorMeta,
} from "../src/core/editorMeta.ts";

const here = dirname(fileURLToPath(import.meta.url));
const samplePath = resolve(here, "../src/assets/dax-default.xml");
const sampleText = readFileSync(samplePath, "utf8");

function loadSample(): { analysis: DocumentAnalysis; doc: ReturnType<typeof parseXml>; drafts: Record<string, TuningDraft> } {
  const doc = parseXml(sampleText);
  const analysis = analyzeDocument(doc, sampleText);
  const drafts: Record<string, TuningDraft> = {};
  for (const info of analysis.infos) drafts[info.name] = createInitialDraft(info);
  return { analysis, doc, drafts };
}

test("xml parser round-trips the DAX sample byte for byte", () => {
  const doc = parseXml(sampleText);
  assert.equal(serializeXml(doc), sampleText);
});

test("xml parser reports malformed XML", () => {
  assert.throws(() => parseXml("<a><b></a>"), /不匹配/);
  assert.throws(() => parseXml("<a"), /未闭合/);
  assert.throws(() => parseXml("<a x=1/>"), /引号/);
});

test("analyzeDocument finds base tunings and 15 landscape variants", () => {
  const { analysis } = loadSample();
  assert.deepEqual(
    analysis.infos.map((info) => info.name),
    ["speaker_landscape", "speaker_portrait", "headphone", "unknown"],
  );
  assert.equal(analysis.tuningCount, 19);
  assert.equal(analysis.formatVersion, "3.9.1");
  assert.equal(analysis.toolVersion, "3.18.0");

  const landscape = analysis.infoMap.speaker_landscape;
  assert.equal(landscape.variantLevels.length, 15);
  assert.equal(landscape.defaultEnabled, true);
  assert.equal(landscape.defaultDeviceIdTemplate, "speaker_{level}");
  assert.equal(landscape.deviceEndpointPort, "internal_speaker");
  assert.equal(landscape.groups.length, 6);
  assert.equal(landscape.groups[0].bandRows.length, 20);
  assert.equal(landscape.groups[1].bandRows.length, 20);
  assert.ok(landscape.fields.some((field) => field.key.endsWith("@gain_left")));
  assert.ok(landscape.fields.some((field) => field.kind === "vector"));
  assert.ok(landscape.fields.some((field) => field.kind === "bool"));
  assert.equal(landscape.fields.filter((field) => field.group === "optimizer-bands").length, 40);
  assert.equal(landscape.fields.filter((field) => field.group === "regulator-bands").length, 60);
  assert.ok(landscape.fields.some((field) => field.key.includes("element[3]@value")));

  const portrait = analysis.infoMap.speaker_portrait;
  assert.equal(portrait.variantLevels.length, 0);
  assert.equal(portrait.defaultEnabled, false);
  assert.equal(portrait.defaultDeviceIdTemplate, "speaker_portrait_{level}");
});

test("rule input distinguishes numbers, functions and syntax errors", () => {
  assert.equal(parseRuleInput("").kind, "none");
  assert.deepEqual(parseRuleInput(" -5 "), {
    kind: "delta",
    raw: " -5 ",
    text: "-5",
    delta: -5,
  });
  assert.equal(parseRuleInput("2.5").kind, "delta");
  assert.equal(parseRuleInput("base - (level - 7) * 5").kind, "function");
  assert.equal(parseRuleInput("(base, level) => base - (level - 7) * 5").kind, "function");
  assert.equal(parseRuleInput("level => base + (level - 7) * 2").kind, "function");
  assert.equal(parseRuleInput("base - ").kind, "invalid");
  assert.equal(parseRuleInput("5").delta, 5);
});

test("unit and range metadata follows the reverse-engineering handbook", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const byTag = (tag: string) => info.fields.find((field) => field.tag === tag)!;

  // 1/16 dB gains on optimizer bands.
  const gain = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left",
  )!;
  let meta = getFieldDisplayMeta(gain)!;
  assert.equal(meta.badge, "1/16 dB");
  assert.equal(meta.range, "限幅 -480 ~ 480（-30 ~ +30 dB）");
  assert.equal(fieldValueConversion(gain, "50"), "+3.13 dB");
  assert.equal(formatConvertedValue(gain.unitMeta!.base, -64), "-4.00 dB");

  // Scalar dB advice.
  const boost = byTag("bass-enhancer-boost");
  meta = getFieldDisplayMeta(boost)!;
  assert.equal(meta.badge, "1/16 dB");
  assert.equal(meta.range, "建议 ≤ 96（≤ +6 dB）");
  assert.match(meta.hint ?? "", /外放建议/);

  // Physical units and recommendations.
  assert.equal(getFieldDisplayMeta(byTag("bass-enhancer-cutoff-frequency"))!.range, "建议 80 ~ 120 Hz");
  assert.equal(getFieldDisplayMeta(byTag("bass-enhancer-width"))!.range, "建议 8 ~ 32");
  assert.equal(
    getFieldDisplayMeta(byTag("virtualizer-front-speaker-angle"))!.range,
    "建议 10 ~ 30°",
  );
  assert.equal(getFieldDisplayMeta(byTag("virtualizer-front-speaker-angle"))!.badge, "°");
  assert.equal(getFieldDisplayMeta(byTag("volume-modeler-calibration"))!.badge, "1/16 dB");
  assert.equal(getFieldDisplayMeta(byTag("volume-modeler-calibration"))!.range, "范围未限定");

  // Threshold values are dB but have no documented hard/recommended range.
  const threshold = info.fields.find(
    (field) => field.tag === "band_regulator" && field.attr === "threshold_low",
  )!;
  meta = getFieldDisplayMeta(threshold)!;
  assert.equal(meta.badge, "1/16 dB");
  assert.equal(meta.range, "范围未限定");
  assert.match(meta.hint ?? "", /下阈值/);

  // Harmonic sub-gains: hard limit [-480, 96].
  const harmonic2 = info.fields.find(
    (field) => field.tag === "virtual-bass-subgains" && field.attr === "harmonic_2",
  )!;
  meta = getFieldDisplayMeta(harmonic2)!;
  assert.equal(meta.badge, "1/16 dB");
  assert.equal(meta.range, "限幅 -480 ~ 96（-30 ~ +6 dB）");

  // Uniform dB vector.
  const harm = byTag("virtual-bass-harmgains");
  meta = getFieldDisplayMeta(harm)!;
  assert.equal(meta.badge, "1/16 dB · 9 项");
  assert.equal(meta.range, "每项限幅 -2080 ~ 480（-130 ~ +30 dB）");
  assert.equal(checkRangeViolation(harm, harm.original), null);
  assert.equal(
    checkRangeViolation(harm, "32,500,64,32,0,0,0,0,0"),
    "第 2 项超出限幅 -2080 ~ 480（-130 ~ +30 dB），当前 500（+31.25 dB）",
  );

  // Hz fields on source frequencies.
  const srcHigh = info.fields.find(
    (field) => field.tag === "virtual-bass-src-freqs" && field.attr === "frequency_high",
  )!;
  assert.equal(getFieldDisplayMeta(srcHigh)!.badge, "Hz");
  assert.equal(getFieldDisplayMeta(srcHigh)!.range, "范围未限定");
});

test("structured vectors expose per-component units and limits", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const byTag = (tag: string) => info.fields.find((field) => field.tag === tag)!;

  // bass-mbdrc-tuning: 8 bands x 10 fields, modulo metadata.
  const mbdrc = byTag("bass-mbdrc-tuning");
  const mbdrcMeta = getFieldDisplayMeta(mbdrc)!;
  assert.equal(mbdrcMeta.badge, "8 频带 × 10 字段 · 80 项");
  assert.equal(mbdrcMeta.range, "逐项限幅（展开分量说明查看）");
  assert.equal(mbdrcMeta.hasVectorDetails, true);
  const mbdrcDetails = getVectorDetails(mbdrc)!;
  assert.equal(mbdrcDetails.items.length, 10);
  assert.equal(mbdrcDetails.items[0].label, "第 1 项 · 使能");
  assert.equal(mbdrcDetails.items[0].badge, "标志");
  assert.equal(mbdrcDetails.items[0].range, "限幅 0 / 1（0 = 整组忽略）");
  assert.equal(mbdrcDetails.items[1].badge, "1/16 dB");
  assert.equal(mbdrcDetails.items[1].range, "限幅 -2080 ~ 0（-130 ~ 0 dB）");
  assert.equal(mbdrcDetails.items[7].badge, "ms");
  assert.equal(mbdrcDetails.items[7].range, "限幅 1 ~ 1000 ms");
  assert.equal(mbdrcDetails.items[9].badge, "1/16 dB");
  assert.match(mbdrcDetails.note ?? "", /每 10 项循环一次（8 组 \/ 频带）/);
  assert.equal(checkRangeViolation(mbdrc, mbdrc.original), null);

  // Validate a bad component inside the 80-value array.
  const parts = mbdrc.original.split(",");
  parts[9] = "0";
  parts[10] = "2"; // band 1 enable must be 0/1
  assert.equal(
    checkRangeViolation(mbdrc, parts.join(",")),
    "第 11 项（使能）超出限幅 0 / 1（0 = 整组忽略），当前 2",
  );

  // virtual-bass-compressor-tuning: exact 7 components.
  const comp = byTag("virtual-bass-compressor-tuning");
  const compMeta = getFieldDisplayMeta(comp)!;
  assert.equal(compMeta.badge, "虚拟低音压缩器 · 7 项");
  const compDetails = getVectorDetails(comp)!;
  assert.equal(compDetails.items.length, 7);
  assert.equal(compDetails.items[0].range, "使能标志：≥ 1 为使能（0 = 关闭）");
  assert.equal(compDetails.items[1].range, "限幅 -384 ~ 384");
  assert.equal(compDetails.items[4].range, "限幅 ≤ 192");
  assert.equal(compDetails.items[6].range, "文档未给出限幅");
  assert.equal(checkRangeViolation(comp, comp.original), null);
  assert.match(
    checkRangeViolation(comp, "0,400,-544,80,32,30,32") ?? "",
    /第 2 项超出限幅 -384 ~ 384/,
  );

  // Rendering config: Q15 angles and 0..3 flags.
  const render = byTag("advanced-speaker-virtualizer-rendering-config");
  assert.equal(getFieldDisplayMeta(render)!.badge, "渲染配置 · 8 项");
  const renderDetails = getVectorDetails(render)!;
  assert.equal(renderDetails.items[1].badge, "Q15");
  assert.equal(renderDetails.items[1].range, "范围未限定");
  assert.equal(renderDetails.items[4].badge, "枚举");
  assert.equal(renderDetails.items[4].range, "限幅 0 ~ 3");
  assert.equal(checkRangeViolation(render, render.original), null);
  assert.match(
    checkRangeViolation(render, "16,32603,11305,5079,1,3,4,1") ?? "",
    /第 7 项（枚举 \/ 标志）超出限幅 0 ~ 3/,
  );

  // Mix matrix element: start channel + count + Q15 coefficients.
  const element = byTag("element");
  const elementMeta = getFieldDisplayMeta(element)!;
  assert.equal(elementMeta.range, "格式与单位见分量说明");
  const elementDetails = getVectorDetails(element)!;
  assert.equal(elementDetails.items.length, 3);
  assert.deepEqual(
    elementDetails.items.map((item) => item.label),
    ["第 1 项 · 起始输出通道", "第 2 项 · 系数个数 n", "第 3 项起（4 项） · Q15 系数"],
  );
  assert.equal(elementDetails.items[2].badge, "Q15");
  assert.equal(elementDetails.items[2].hint, undefined);

  // Enum modes use documented bounds.
  const heightMode = byTag("height-filter-mode");
  assert.equal(getFieldDisplayMeta(heightMode)!.badge, "模式");
  assert.equal(getFieldDisplayMeta(heightMode)!.range, "限幅 0 / 1");
  assert.match(
    checkRangeViolation(heightMode, "2") ?? "",
    /超出限幅 0 \/ 1，当前 2/,
  );
});

test("sample tunings stay within documented hard limits (speaker/headphone)", () => {
  const { analysis } = loadSample();
  for (const name of ["speaker_landscape", "speaker_portrait", "headphone"]) {
    const info = analysis.infoMap[name];
    const draft = createInitialDraft(info);
    const evaluation = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs);
    const warnings = Object.values(evaluation.byField)
      .filter((fieldEval) => fieldEval.baseWarning)
      .map((fieldEval) => `${fieldEval.field.label}: ${fieldEval.baseWarning}`);
    assert.deepEqual(warnings, [], `${name} should have no base range warnings`);
  }
});

test("range violations surface as non-blocking warnings for bases and rules", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const gain = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left",
  )!;

  // Out-of-range base value.
  draft.baseValues[gain.key] = "500";
  let evaluation = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs);
  const fieldEval = evaluation.byField[gain.key];
  assert.equal(fieldEval.baseError, undefined);
  assert.match(fieldEval.baseWarning ?? "", /超出限幅 -480 ~ 480（-30 ~ \+30 dB）/);
  assert.ok(fieldEval.warnings[7]);

  let issues = collectDraftIssues(info, draft);
  assert.equal(issues.errors.length, 0);
  assert.ok(
    issues.warnings.some(
      (warning) =>
        warning.kind === "range" &&
        warning.fieldKey === gain.key &&
        warning.message.startsWith("基准值超出限幅"),
    ),
  );
  let generated = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  // Existing range warnings do not block saving.
  assert.equal(generated.errors.length, 0);
  assert.ok(generated.warnings.some((warning) => warning.kind === "range" && warning.tuning === "speaker_landscape"));

  // Rule results out of range.
  draft.baseValues[gain.key] = "50";
  draft.ruleInputs[gain.key] = "-70";
  evaluation = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs);
  const ruleEval = evaluation.byField[gain.key];
  assert.equal(ruleEval.values[7], "50");
  assert.equal(ruleEval.values[15], "-510");
  assert.equal(ruleEval.warnings[7], undefined);
  assert.match(ruleEval.warnings[15] ?? "", /超出限幅 -480 ~ 480/);

  issues = collectDraftIssues(info, draft);
  assert.equal(issues.errors.length, 0);
  const ruleWarning = issues.warnings.find(
    (warning) => warning.kind === "range" && warning.fieldKey === gain.key,
  );
  assert.ok(ruleWarning);
  assert.match(ruleWarning.message, /^规则结果在 L15 超出限幅 -480 ~ 480/);

  generated = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(generated.errors.length, 0);
  assert.ok(generated.warnings.some((warning) => warning.kind === "range" && warning.fieldKey === gain.key));
});

test("frequency chart uses a log frequency axis and nice dB ticks", () => {
  // Log scale: 20 Hz..20 kHz across the full axis width.
  assert.equal(logFrequencyPosition(CHART_FREQ_MIN), 0);
  assert.equal(logFrequencyPosition(CHART_FREQ_MAX), 1);
  assert.ok(Math.abs(logFrequencyPosition(200) - 1 / 3) < 1e-9);
  assert.ok(Math.abs(logFrequencyPosition(2000) - 2 / 3) < 1e-9);
  // 20 bands of the DAX file are monotonically increasing on the axis.
  const bands = [47, 141, 234, 328, 469, 656, 844, 1031, 1313, 1688, 2250, 3000, 3750, 4688, 5813, 7125, 9000, 11250, 13875, 19688];
  const positions = bands.map((f) => logFrequencyPosition(f));
  assert.ok(positions.every((p, i) => i === 0 || p > positions[i - 1]));
  // Out-of-range frequencies are clamped to the axis edges.
  assert.equal(logFrequencyPosition(5), 0);
  assert.equal(logFrequencyPosition(50000), 1);

  // Axis ticks: 1-2-5 major ticks per decade, plus minor ticks.
  const ticks = buildFrequencyTicks();
  assert.deepEqual(ticks.filter(isMajorFrequencyTick), [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]);
  assert.ok(ticks.includes(47) === false); // data points are not axis ticks
  assert.ok(ticks.includes(300) && ticks.includes(4000) && ticks.includes(15000));
  assert.equal(formatFrequencyTick(1000), "1k");
  assert.equal(formatFrequencyTick(20000), "20k");
  assert.equal(formatFrequencyTick(50), "50");

  // dB axis: always includes 0 dB and covers the data with a nice step.
  const domain = buildDbDomain([-6.875, 3.125]);
  assert.equal(domain.min, -8);
  assert.equal(domain.max, 4);
  assert.equal(domain.step, 2);
  assert.deepEqual(domain.ticks, [-8, -6, -4, -2, 0, 2, 4]);

  const flat = buildDbDomain([0, 0]);
  assert.ok(flat.min <= 0 && flat.max >= 0);
  assert.ok(flat.ticks.includes(0));
  assert.equal(formatDbValue(3.125), "+3.13 dB");
  assert.equal(formatDbValue(-6.875), "-6.88 dB");
  assert.equal(formatDbValue(0), "0.00 dB");
  assert.equal(formatDbValue(null), "—");
});

test("pink-noise compensation makes an ideal pink playback response flat", () => {
  const sampleRate = 48000;
  const fftSize = 16384;
  const binCount = fftSize / 2;
  const pink = Array.from({ length: binCount }, (_, bin) => {
    const frequency = (bin * sampleRate) / fftSize;
    return frequency > 0 ? -40 - 10 * Math.log10(frequency / 1031) : -160;
  });

  // Raw mean PSD keeps the 3 dB/octave pink tilt (≈ +13.4 dB at 47 Hz).
  const raw47 = averagePowerAtFrequency(pink, 47, sampleRate, fftSize);
  const raw1031 = averagePowerAtFrequency(pink, 1031, sampleRate, fftSize);
  assert.ok(Math.abs(raw47 - raw1031 - 13.4) < 0.6);

  // Pink compensation flattens an ideal system across all bands and spectrum points.
  const bands = extractBandLevels(pink, sampleRate, fftSize);
  assert.equal(bands.length, 20);
  assert.ok(bands.every((value) => Math.abs(value + 40) < 0.6), JSON.stringify(bands));
  const spectrum = buildLogSpectrum(pink, sampleRate, fftSize, 110);
  assert.ok(spectrum.every((point) => Math.abs(point.db + 40) < 0.8));
  const data = buildMeasuredChannelData(pink, sampleRate, fftSize);
  assert.ok(Math.abs(data.referenceLevel + 40) < 0.6);
});

test("measurement helpers extract 20-band levels and log spectrum from FFT bins", () => {
  const sampleRate = 48000;
  const fftSize = 16384;
  const binCount = fftSize / 2;
  // Pink-noise playback with a +30 dB feature around 1 kHz and -50 dB elsewhere.
  const shaped = Array.from({ length: binCount }, (_, bin) => {
    const frequency = (bin * sampleRate) / fftSize;
    const pink = frequency > 0 ? -40 - 10 * Math.log10(frequency / 1031) : -160;
    return frequency >= 900 && frequency <= 1200 ? pink + 30 : pink - 50;
  });
  const bandLevels = extractBandLevels(shaped, sampleRate, fftSize);
  const index1031 = CALIBRATION_FREQUENCIES.indexOf(1031);
  const index47 = CALIBRATION_FREQUENCIES.indexOf(47);
  assert.ok(Math.abs(bandLevels[index1031] - -10) < 0.05);
  assert.ok(Math.abs(bandLevels[index47] - -90) < 0.05);

  const spectrum = buildLogSpectrum(shaped, sampleRate, fftSize, 110);
  assert.equal(spectrum.length, 110);
  assert.ok(Math.abs(spectrum[0].frequency - 20) < 1e-6);
  assert.ok(Math.abs(spectrum[109].frequency - 20000) < 1e-3);
  assert.ok(spectrum.every((point, index) => index === 0 || point.frequency > spectrum[index - 1].frequency));

  const data = buildMeasuredChannelData(shaped, sampleRate, fftSize);
  assert.equal(data.bands.length, 20);
  assert.ok(data.referenceLevel > -90 && data.referenceLevel < 0);
  assert.equal(data.spectrum.length, 110);
});

test("calibration suggestions support left-to-right, right-to-left and average modes with a multiplier", () => {
  const fullRange: FitRange = { lowHz: FIT_RANGE_MIN, highHz: FIT_RANGE_MAX };
  const zeros = new Array<number>(20).fill(0);
  const left = zeros.map((_, index) => (index === 1 ? -4 : index === 3 ? 2 : 0));
  const right = zeros.map((_, index) => (index === 1 ? 0 : index === 3 ? -2 : 0));

  const leftToRight = buildSuggestions(left, right, "left-to-right", 0.5, fullRange);
  assert.equal(leftToRight.length, 20);
  assert.equal(leftToRight[1].leftDeltaRaw, 32); // +4 dB * 16 * 0.5
  assert.equal(leftToRight[1].rightDeltaRaw, 0);
  assert.equal(leftToRight[3].leftDeltaRaw, -32);
  assert.equal(leftToRight[0].leftDeltaRaw, 0);
  assert.equal(leftToRight[1].diffDb, -4);

  const rightToLeft = buildSuggestions(left, right, "right-to-left", 0.5, fullRange);
  assert.equal(rightToLeft[1].leftDeltaRaw, 0);
  assert.equal(rightToLeft[1].rightDeltaRaw, -32);
  assert.equal(rightToLeft[3].rightDeltaRaw, 32);

  const average = buildSuggestions(left, right, "average", 0.5, fullRange);
  assert.equal(average[1].leftDeltaRaw, 16); // +2 dB * 16 * 0.5
  assert.equal(average[1].rightDeltaRaw, -16);
  assert.equal(average[3].leftDeltaRaw, -16);
  assert.equal(average[3].rightDeltaRaw, 16);

  const full = buildSuggestions(left, right, "left-to-right", 1, fullRange);
  assert.equal(full[1].leftDeltaRaw, 64);

  assert.equal(formatSignedRaw(32), "+32");
  assert.equal(formatSignedRaw(-16), "-16");
  assert.equal(formatSignedRaw(0), "0");
  assert.equal(formatSignedDb(16), "+1.00 dB");
  assert.equal(formatSignedDb(-8), "-0.50 dB");
});

test("calibration plan applies multiplier-scaled deltas to optimizer base values and clamps to ±480", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const group = info.groups.find((item) => item.id === "optimizer-bands")!;
  const bands: CalibrationBand[] = group.bandRows.map((row) => ({
    frequency: Number(row.frequency),
    gainLeft: row.fields.gain_left,
    gainRight: row.fields.gain_right,
  }));
  const draft = createInitialDraft(info);

  const rows: CalibrationSuggestion[] = CALIBRATION_FREQUENCIES.map((frequency) => ({
    frequency,
    leftDb: 0,
    rightDb: 0,
    diffDb: 0,
    inRange: true,
    leftCorrectionDb: 0,
    rightCorrectionDb: 0,
    leftDeltaRaw: frequency === 47 ? 16 : 0,
    rightDeltaRaw: frequency === 47 ? -16 : 0,
  }));
  const plan = applyCalibrationPlan(rows, bands, draft.baseValues);
  // 47 Hz base: gain_left=50, gain_right=50 -> 66 / 34.
  assert.equal(plan.updates[bands[0].gainLeft.key], "66");
  assert.equal(plan.updates[bands[0].gainRight.key], "34");
  assert.equal(Object.keys(plan.updates).length, 2);
  assert.equal(plan.newLeft[0], 66);
  assert.equal(plan.newRight[0], 34);
  assert.equal(plan.newLeft[1], 50);

  // Clamping at the documented ±480 limit and rounding of current base values.
  const fakeField = (key: string, original: string) =>
    ({ key, original } as Parameters<typeof getCurrentBaseRaw>[0]);
  const clampedBands: CalibrationBand[] = [
    {
      frequency: 47,
      gainLeft: fakeField("L", "470"),
      gainRight: fakeField("R", "-470"),
    },
  ];
  const clampedRows: CalibrationSuggestion[] = [
    {
      frequency: 47,
      leftDb: 0,
      rightDb: 0,
      diffDb: 0,
      inRange: true,
      leftCorrectionDb: 0,
      rightCorrectionDb: 0,
      leftDeltaRaw: 100,
      rightDeltaRaw: -100,
    },
  ];
  const clamped = applyCalibrationPlan(clampedRows, clampedBands, { L: "470.2", R: "-470" });
  assert.equal(clamped.updates.L, "480");
  assert.equal(clamped.updates.R, "-480");

  assert.equal(getCurrentBaseRaw(fakeField("missing", "42.4"), {}), 42);
  assert.equal(getCurrentBaseRaw(fakeField("bad", "50"), { bad: "abc" }), 50);
});

test("common reference offset keeps the L/R difference after normalisation", () => {
  const left = Array.from({ length: 20 }, (_, index) => index * 0.5 - 2);
  const right = left.map((value) => value + 6);
  const offset = commonReferenceOffset(left, right);
  assert.ok(Number.isFinite(offset));
  const normalizedLeft = normalizeBands(left, offset)!;
  const normalizedRight = normalizeBands(right, offset)!;
  for (let index = 0; index < 20; index++) {
    assert.ok(
      Math.abs(normalizedLeft[index] - normalizedRight[index] - (left[index] - right[index])) < 1e-9,
    );
  }
  assert.equal(commonReferenceOffset(null, null), 0);
  assert.equal(normalizeBands(null, 3), null);
});

test("overall target curve presets are 20 bands relative to 1 kHz", () => {
  assert.equal(TARGET_CURVES.flat.bands.length, 20);
  assert.ok(TARGET_CURVES.flat.bands.every((value) => value === 0));
  assert.equal(TARGET_CURVES.harman.bands.length, 20);
  const anchorIndex = CALIBRATION_FREQUENCIES.indexOf(1031);
  assert.equal(anchorIndex, 7);
  assert.equal(TARGET_CURVES.harman.bands[anchorIndex], 0);
  // Harman-style: bass boost relative to 1 kHz, high frequencies gently rolled off.
  assert.ok(TARGET_CURVES.harman.bands[0] > 0);
  assert.ok(TARGET_CURVES.harman.bands[19] < 0);
  assert.ok(TARGET_CURVES.harman.bands[0] > TARGET_CURVES.harman.bands[5]);
  assert.ok(TARGET_CURVES.harman.bands[7] > TARGET_CURVES.harman.bands[12]);
});

test("normalizeToAnchor aligns the 1 kHz band to 0 dB and keeps spectral shape", () => {
  const bands = CALIBRATION_FREQUENCIES.map((_, index) => -30 - index);
  const spectrum = [
    { frequency: 20, db: -40 },
    { frequency: 1031, db: -37 },
    { frequency: 20000, db: -50 },
  ];
  const result = normalizeToAnchor(bands, spectrum);
  assert.equal(result.offset, -37);
  assert.equal(result.bands![7], 0);
  assert.equal(result.bands![0], 7);
  assert.equal(result.spectrum[0].db, -3);
  assert.equal(result.spectrum[1].db, 0);
  assert.deepEqual(normalizeToAnchor(null, null), { bands: null, spectrum: [], offset: 0 });
});

test("interpolateLogTable interpolates linearly in log frequency and clamps ends", () => {
  const out = interpolateLogTable([100, 1000], [0, 10], [50, 100, 316.227766, 1000, 5000]);
  assert.ok(Math.abs(out[0] - 0) < 1e-9);
  assert.ok(Math.abs(out[1] - 0) < 1e-9);
  assert.ok(Math.abs(out[2] - 5) < 0.01);
  assert.ok(Math.abs(out[3] - 10) < 1e-9);
  assert.ok(Math.abs(out[4] - 10) < 1e-9);
  assert.deepEqual(interpolateLogTable([], [], [100, 200]), [0, 0]);
});

test("target suggestions move the measured response toward the target with the multiplier", () => {
  const fullRange: FitRange = { lowHz: FIT_RANGE_MIN, highHz: FIT_RANGE_MAX };
  const target = new Array<number>(20).fill(0);
  const measured = new Array<number>(20).fill(0).map((_, index) =>
    index === 0 ? -4 : index === 19 ? 6 : 0,
  );
  // 47 Hz measured -4 dB, target 0 -> +4 dB, ×0.5 -> +32 raw.
  const half = buildTargetSuggestions(measured, target, 0.5, fullRange);
  assert.equal(half[0].correctionDb, 4);
  assert.equal(half[0].deltaRaw, 32);
  // 19688 Hz measured +6 dB, target 0 -> -6 dB, ×0.5 -> -48 raw.
  assert.equal(half[19].correctionDb, -6);
  assert.equal(half[19].deltaRaw, -48);
  assert.equal(half[7].deltaRaw, 0);

  const full = buildTargetSuggestions(measured, target, 1, fullRange);
  assert.equal(full[0].deltaRaw, 64);
  assert.equal(full[19].deltaRaw, -96);

  // Custom target: +2 dB target at 47 Hz against -4 dB measured -> +6 dB.
  const customTarget = target.map((_, index) => (index === 0 ? 2 : 0));
  const custom = buildTargetSuggestions(measured, customTarget, 0.5, fullRange);
  assert.equal(custom[0].correctionDb, 6);
  assert.equal(custom[0].deltaRaw, 48);
});

test("fit range defaults to 200–20000 Hz and excludes out-of-range bands", () => {
  assert.deepEqual(DEFAULT_FIT_RANGE, { lowHz: 200, highHz: 20000 });
  const swapped = normalizeFitRange(500, 100);
  assert.equal(swapped.lowHz, 100);
  assert.equal(swapped.highHz, 500);
  const clamped = normalizeFitRange(5, 99999);
  assert.equal(clamped.lowHz, FIT_RANGE_MIN);
  assert.equal(clamped.highHz, FIT_RANGE_MAX);
  const fallback = normalizeFitRange(Number.NaN, 8000);
  assert.equal(fallback.lowHz, 200);
  assert.equal(fallback.highHz, 8000);

  assert.equal(isFrequencyInFitRange(200, DEFAULT_FIT_RANGE), true);
  assert.equal(isFrequencyInFitRange(20000, DEFAULT_FIT_RANGE), true);
  assert.equal(isFrequencyInFitRange(141, DEFAULT_FIT_RANGE), false);
  assert.equal(countBandsInFitRange(CALIBRATION_FREQUENCIES, DEFAULT_FIT_RANGE), 18);
  assert.equal(countBandsInFitRange(CALIBRATION_FREQUENCIES, { lowHz: 1000, highHz: 4000 }), 6);

  const zeros = new Array<number>(20).fill(0);
  // 47 Hz and 141 Hz are below the default 200 Hz lower bound; 328 Hz is in range.
  const left = zeros.map((_, index) => (index <= 1 || index === 3 ? -4 : 0));
  const defaultSuggestions = buildSuggestions(left, zeros, "left-to-right", 0.5);
  assert.equal(defaultSuggestions[0].inRange, false);
  assert.equal(defaultSuggestions[0].leftDeltaRaw, 0);
  assert.equal(defaultSuggestions[1].inRange, false);
  assert.equal(defaultSuggestions[1].leftDeltaRaw, 0);
  assert.equal(defaultSuggestions[2].inRange, true);
  assert.equal(defaultSuggestions[3].inRange, true);
  assert.equal(defaultSuggestions[3].leftDeltaRaw, 32);

  const measured = zeros.map((_, index) => (index === 0 ? -4 : index === 19 ? 6 : 0));
  const targetDefault = buildTargetSuggestions(measured, zeros, 0.5);
  assert.equal(targetDefault[0].inRange, false);
  assert.equal(targetDefault[0].deltaRaw, 0);
  assert.equal(targetDefault[19].inRange, true);
  assert.equal(targetDefault[19].deltaRaw, -48);

  const targetAll = buildTargetSuggestions(measured, zeros, 0.5, {
    lowHz: FIT_RANGE_MIN,
    highHz: FIT_RANGE_MAX,
  });
  assert.equal(targetAll[0].inRange, true);
  assert.equal(targetAll[0].deltaRaw, 32);
});

test("applyTargetPlan adds the same delta to both channels and preserves L/R balance", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const group = info.groups.find((item) => item.id === "optimizer-bands")!;
  const bands: CalibrationBand[] = group.bandRows.map((row) => ({
    frequency: Number(row.frequency),
    gainLeft: row.fields.gain_left,
    gainRight: row.fields.gain_right,
  }));
  const draft = createInitialDraft(info);
  // 47 Hz base: L=50, R=50 -> +32 => 82/82.
  // 328 Hz base: L=40, R=20 -> -16 => 24/4 (L/R difference preserved).
  const rows: TargetSuggestion[] = CALIBRATION_FREQUENCIES.map((frequency) => ({
    frequency,
    targetDb: 0,
    measuredDb: 0,
    inRange: true,
    correctionDb: 0,
    deltaRaw: frequency === 47 ? 32 : frequency === 328 ? -16 : 0,
  }));
  const plan = applyTargetPlan(rows, bands, draft.baseValues);
  const byFrequency = new Map(bands.map((band, index) => [band.frequency, { band, index }]));
  const f47 = byFrequency.get(47)!;
  const f328 = byFrequency.get(328)!;
  const f141 = byFrequency.get(141)!;

  assert.equal(plan.updates[f47.band.gainLeft.key], "82");
  assert.equal(plan.updates[f47.band.gainRight.key], "82");
  assert.equal(plan.newLeft[f328.index], 24);
  assert.equal(plan.newRight[f328.index], 4);
  assert.equal(plan.updates[f328.band.gainLeft.key], "24");
  assert.equal(plan.updates[f328.band.gainRight.key], "4");
  assert.equal(Object.keys(plan.updates).length, 4);
  assert.equal(plan.newLeft[f141.index], 50);
  assert.equal(plan.newRight[f141.index], 50);
  assert.equal(plan.updates[f141.band.gainLeft.key], undefined);
});

test("numeric delta is centred on level 7", () => {
  const { analysis } = loadSample();
  const landscape = analysis.infoMap.speaker_landscape;
  const item = landscape.fields.find(
    (field) => field.tag === "bass-enhancer-boost",
  )!;
  assert.equal(item.kind, "number");
  const at = (level: number) => previewRuleValue(item, "84", "-10", level);
  assert.deepEqual(at(7), { ok: true, value: "84" });
  assert.deepEqual(at(8), { ok: true, value: "74" });
  assert.deepEqual(at(6), { ok: true, value: "94" });
  assert.deepEqual(at(1), { ok: true, value: "144" });
  assert.deepEqual(at(15), { ok: true, value: "4" });
});

test("function rules evaluate directly including level 7", () => {
  const { analysis } = loadSample();
  const fields = analysis.infoMap.speaker_landscape.fields;
  const boost = fields.find((field) => field.tag === "bass-enhancer-boost")!;
  assert.deepEqual(
    previewRuleValue(boost, "84", "clamp(base - (level - 7) * 10, 20, 100)", 15),
    { ok: true, value: "20" },
  );
  assert.deepEqual(
    previewRuleValue(boost, "84", "clamp(base - (level - 7) * 10, 20, 100)", 7),
    { ok: true, value: "84" },
  );
  assert.deepEqual(
    previewRuleValue(boost, "84", "base + (level - 7) * 2", 7),
    { ok: true, value: "84" },
  );
  assert.deepEqual(
    previewRuleValue(boost, "84", "level => base + (level - 7) * 2", 9),
    { ok: true, value: "88" },
  );
  assert.deepEqual(
    previewRuleValue(boost, "84", "(base, level) => base + (level - 7) * 2", 9),
    { ok: true, value: "88" },
  );
  // A function that changes level 7 directly.
  assert.deepEqual(
    previewRuleValue(boost, "84", "base * 0.5", 7),
    { ok: true, value: "42" },
  );
  // Runtime errors are surfaced.
  const bad = previewRuleValue(boost, "84", "missingVariable * 2", 8);
  assert.equal(bad.ok, false);
});

test("vector and boolean function rules", () => {
  const { analysis } = loadSample();
  const fields = analysis.infoMap.speaker_landscape.fields;
  const harm = fields.find((field) => field.tag === "virtual-bass-harmgains")!;
  assert.equal(harm.kind, "vector");
  assert.deepEqual(
    previewRuleValue(
      harm,
      "32,96,64,32,0,0,0,0,0",
      "base.map((v, i) => i === 0 ? v - (level - 7) * 6 : v)",
      8,
    ),
    { ok: true, value: "26,96,64,32,0,0,0,0,0" },
  );
  // Numeric delta shifts every element of a vector.
  assert.deepEqual(
    previewRuleValue(harm, "32,96,64,32,0,0,0,0,0", "5", 8),
    { ok: true, value: "37,101,69,37,5,5,5,5,5" },
  );
  // A scalar function result broadcasts to every element.
  assert.deepEqual(
    previewRuleValue(harm, "32,96,64,32,0,0,0,0,0", "(base, level) => 0", 9),
    { ok: true, value: "0,0,0,0,0,0,0,0,0" },
  );
  assert.deepEqual(
    previewRuleValue(harm, "32,96,64,32,0,0,0,0,0", "base.map(v => v * 0.5)", 7),
    { ok: true, value: "16,48,32,16,0,0,0,0,0" },
  );
  const wrongLength = previewRuleValue(harm, "1,2,3,4,5,6,7,8,9", "[1,2]", 8);
  assert.equal(wrongLength.ok, false);

  const regEnable = fields.find((field) => field.tag === "regulator-enable")!;
  assert.equal(regEnable.kind, "bool");
  assert.deepEqual(previewRuleValue(regEnable, "true", "level <= 6", 5), {
    ok: true,
    value: "true",
  });
  assert.deepEqual(previewRuleValue(regEnable, "true", "level <= 6", 7), {
    ok: true,
    value: "false",
  });
  const deltaOnBool = previewRuleValue(regEnable, "true", "-1", 8);
  assert.equal(deltaOnBool.ok, false);
});

test("rule functions receive frequency and bandIndex for band fields", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const findBand = (freq: string, attr: string) =>
    info.fields.find(
      (field) => field.tag === "band_optimizer" && field.attr === attr && field.identifier === freq,
    )!;
  const gain47 = findBand("47 Hz", "gain_left");
  const gain3750 = findBand("3750 Hz", "gain_left");
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;
  const threshold = info.fields.find(
    (field) =>
      field.tag === "band_regulator" &&
      field.attr === "threshold_low" &&
      field.identifier === "141 Hz",
  )!;

  assert.equal(gain47.frequency, 47);
  assert.equal(gain47.bandIndex, 0);
  assert.equal(gain3750.frequency, 3750);
  assert.equal(gain3750.bandIndex, 12);
  assert.equal(threshold.frequency, 141);
  assert.equal(threshold.bandIndex, 1);
  assert.equal(boost.frequency, undefined);
  assert.equal(boost.bandIndex, -1);

  // Outer frequency / bandIndex variables.
  assert.deepEqual(
    previewRuleValue(gain47, "50", "base + (7 - level) * (frequency < 500 ? 10 : 0)", 1),
    { ok: true, value: "110" },
  );
  assert.deepEqual(
    previewRuleValue(gain3750, "-25", "base + (7 - level) * (frequency < 500 ? 10 : 0)", 1),
    { ok: true, value: "-25" },
  );
  assert.deepEqual(
    previewRuleValue(gain47, "50", "base + (7 - level) * (bandIndex < 5 ? 8 : 0)", 1),
    { ok: true, value: "98" },
  );

  // Arrow parameters are mapped by name, including frequency.
  assert.deepEqual(
    previewRuleValue(
      gain47,
      "50",
      "(base, level, offset, frequency) => base - offset * (frequency === 47 ? 12 : 0)",
      8,
    ),
    { ok: true, value: "38" },
  );
  // Arrow function with a statement block.
  assert.deepEqual(
    previewRuleValue(
      gain47,
      "50",
      "(base, level, offset, frequency) => { const k = frequency < 100 ? 6 : 0; return base - offset * k; }",
      1,
    ),
    { ok: true, value: "86" },
  );

  // Non-band fields get frequency = 0 and bandIndex = -1.
  assert.deepEqual(
    previewRuleValue(boost, "84", "frequency === 0 && bandIndex === -1 ? base + 1 : base", 8),
    { ok: true, value: "85" },
  );
  const logError = previewRuleValue(
    boost,
    "84",
    "base + (7 - level) * interp(frequency, [[47,20],[141,16]], true)",
    1,
  );
  assert.equal(logError.ok, false);
  assert.match(logError.ok ? "" : logError.error, /interp 对数插值时 x 必须大于 0/);
});

test("interp helper supports linear and logarithmic interpolation", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const band = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left" && field.identifier === "1031 Hz",
  )!;

  assert.deepEqual(previewRuleValue(band, "0", "interp(5, [[0,10],[10,20]])", 7), {
    ok: true,
    value: "15",
  });
  // Clamped at both ends.
  assert.deepEqual(previewRuleValue(band, "0", "interp(-10, [[0,10],[10,20]])", 7), {
    ok: true,
    value: "10",
  });
  assert.deepEqual(previewRuleValue(band, "0", "interp(99, [[0,10],[10,20]])", 7), {
    ok: true,
    value: "20",
  });
  // Log interpolation: 200 Hz is the geometric mean of 100 and 400 -> midpoint 20.
  assert.deepEqual(previewRuleValue(band, "0", "interp(200, [[100,10],[400,30]], true)", 7), {
    ok: true,
    value: "20",
  });
  // The table is sorted internally.
  assert.deepEqual(previewRuleValue(band, "0", "interp(200, [[400,30],[100,10]], true)", 7), {
    ok: true,
    value: "20",
  });
  const invalid = previewRuleValue(band, "0", "interp(0, [[100,10],[400,30]], true)", 7);
  assert.equal(invalid.ok, false);
});

test("one equal-loudness rule applies to all optimizer bands via frequency", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const equalLoudness = RULE_EXAMPLES.find((example) => example.label === "等响曲线（按频段）");
  assert.ok(equalLoudness, "equal-loudness example should exist");

  const scope = resolveBatchScope("optimizer_all", info.fields, []);
  assert.equal(scope.length, 40);
  const ruleInputs: Record<string, string> = {};
  for (const field of scope) ruleInputs[field.key] = equalLoudness.rule;

  const evaluation = evaluateFields(
    info.fields,
    Object.fromEntries(info.fields.map((field) => [field.key, field.original])),
    ruleInputs,
  );

  const find = (attr: string, freq: string) =>
    info.fields.find(
      (field) => field.tag === "band_optimizer" && field.attr === attr && field.identifier === freq,
    )!;
  const val = (field: (typeof info.fields)[number], level: number) =>
    evaluation.byField[field.key].values[level];

  for (const field of scope) {
    const fieldEval = evaluation.byField[field.key];
    assert.equal(fieldEval.ruleError, undefined, `${field.label} ${field.attr}: ${fieldEval.ruleError}`);
    // L7 is the center: the compensation term is 0 for every band.
    assert.equal(fieldEval.values[7], fieldEval.baseValue);
  }

  const left47 = find("gain_left", "47 Hz"); // base 50, k = 20
  const right47 = find("gain_right", "47 Hz");
  const left1031 = find("gain_left", "1031 Hz"); // k = 0
  const left3000 = find("gain_left", "3000 Hz"); // k = 0
  const left11250 = find("gain_left", "11250 Hz"); // base -20, k = 6

  assert.equal(val(left47, 1), "170"); // 50 + 6 * 20
  assert.equal(val(right47, 1), "170");
  assert.equal(val(left47, 15), "-110"); // 50 - 8 * 20
  for (const level of LEVELS) {
    assert.equal(val(left1031, level), left1031.original);
    assert.equal(val(left3000, level), left3000.original);
  }
  assert.equal(val(left11250, 1), "16"); // -20 + 6 * 6
  assert.equal(val(left11250, 15), "-68"); // -20 - 8 * 6
});

test("evaluateFields validates base values and counts rules", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = createInitialDraft(info);
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;
  draft.ruleInputs[boost.key] = "-10";
  draft.baseValues[boost.key] = "oops";
  const evaluation = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs);
  assert.ok(evaluation.baseErrors[boost.key]);
  assert.equal(evaluation.activeRuleCount, 1);
  assert.equal(evaluation.byField[boost.key].values[15], "oops");

  draft.baseValues[boost.key] = "84";
  const clean = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs);
  assert.equal(Object.keys(clean.baseErrors).length, 0);
  assert.equal(clean.levels[7].values[boost.key], "84");
  assert.equal(clean.levels[15].values[boost.key], "4");
});

test("collectDraftIssues mirrors live editor validation", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = createInitialDraft(info);
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;

  // Imported per-level values present -> no "identical to base" warning.
  let issues = collectDraftIssues(info, draft);
  assert.equal(issues.errors.length, 0);
  assert.ok(!issues.warnings.some((warning) => warning.message.includes("尚未设置")));

  // Without imported overrides and without rules -> advisory warning only.
  draft.levelOverrides = {};
  issues = collectDraftIssues(info, draft);
  assert.equal(issues.errors.length, 0);
  assert.ok(issues.warnings.some((warning) => warning.message.includes("尚未设置变换规则")));

  // Syntax error -> error.
  draft.ruleInputs[boost.key] = "base -";
  issues = collectDraftIssues(info, draft);
  assert.ok(issues.errors.some((issue) => issue.kind === "rule" && issue.fieldKey === boost.key));

  // Function that overrides L7 -> warning.
  draft.ruleInputs[boost.key] = "base + 1";
  issues = collectDraftIssues(info, draft);
  assert.equal(issues.errors.length, 0);
  assert.ok(issues.warnings.some((warning) => warning.message.includes("覆盖")));

  // Disabled generation with existing rules -> warning that rules are not written.
  draft.enabled = false;
  issues = collectDraftIssues(info, draft);
  assert.ok(issues.warnings.some((warning) => warning.message.includes("未启用")));

  // Invalid template -> error while enabled.
  draft.enabled = true;
  draft.deviceIdTemplate = "speaker_static";
  issues = collectDraftIssues(info, draft);
  assert.ok(issues.errors.some((issue) => issue.kind === "template"));

  // Invalid base -> error.
  draft.deviceIdTemplate = "speaker_{level}";
  draft.baseValues[boost.key] = "not-a-number";
  issues = collectDraftIssues(info, draft);
  assert.ok(issues.errors.some((issue) => issue.kind === "base" && issue.fieldKey === boost.key));
});

test("device id templates render and validate unique ids", () => {
  assert.equal(renderDeviceId("speaker_{level}", "speaker_landscape", 7), "speaker_7");
  assert.equal(renderDeviceId("{base}_{level}", "speaker_landscape", 7), "speaker_landscape_7");
  assert.equal(renderDeviceId("{prefix}:{level}", "speaker_landscape", 1), "speaker:1");
  assert.equal(validateDeviceTemplate("speaker_{level}", "speaker_landscape").ok, true);
  assert.equal(validateDeviceTemplate("speaker_static", "speaker_landscape").ok, false);
  assert.equal(validateDeviceTemplate("speaker {level}", "speaker_landscape").ok, false);
  assert.equal(validateDeviceTemplate("", "speaker_landscape").ok, false);
});

test("generation with delta rules rewrites levels and keeps _7 equal to base", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;
  const band47Left = info.fields.find(
    (field) => field.attr === "gain_left" && field.identifier === "47 Hz",
  )!;

  draft.baseValues[boost.key] = "84";
  draft.ruleInputs[boost.key] = "-10";
  draft.baseValues[band47Left.key] = "60";
  draft.ruleInputs[band47Left.key] = "-5";

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.stats.tuningCount, 19);

  const outDoc = parseXml(result.xml);
  // Exact round-trip.
  assert.equal(serializeXml(outDoc), result.xml);
  const root = findRootElement(outDoc)!;
  const tunings = elementChildren(root, "tuning");
  assert.deepEqual(
    tunings.map((tuning) => getAttr(tuning, "name")).slice(0, 17),
    [
      "speaker_landscape",
      "speaker_landscape_15",
      "speaker_landscape_14",
      "speaker_landscape_13",
      "speaker_landscape_12",
      "speaker_landscape_11",
      "speaker_landscape_10",
      "speaker_landscape_9",
      "speaker_landscape_8",
      "speaker_landscape_7",
      "speaker_landscape_6",
      "speaker_landscape_5",
      "speaker_landscape_4",
      "speaker_landscape_3",
      "speaker_landscape_2",
      "speaker_landscape_1",
      "speaker_portrait",
    ],
  );

  const valueAt = (levelName: string, field: (typeof info.fields)[number]) => {
    const tuning = tunings.find((t) => getAttr(t, "name") === levelName)!;
    const el = resolveElementPath(tuning, field.path)!;
    return getAttr(el, field.attr);
  };

  assert.equal(valueAt("speaker_landscape", boost), "84");
  assert.equal(valueAt("speaker_landscape", band47Left), "60");
  assert.equal(valueAt("speaker_landscape_7", boost), "84");
  assert.equal(valueAt("speaker_landscape_7", band47Left), "60");
  assert.equal(valueAt("speaker_landscape_8", boost), "74");
  assert.equal(valueAt("speaker_landscape_8", band47Left), "55");
  assert.equal(valueAt("speaker_landscape_15", boost), "4");
  assert.equal(valueAt("speaker_landscape_15", band47Left), "20");
  assert.equal(valueAt("speaker_landscape_1", boost), "144");
  assert.equal(valueAt("speaker_landscape_1", band47Left), "90");
  // Unruled fields keep the values imported from the existing variants.
  const sib = info.fields.find(
    (field) => field.attr === "gain_right" && field.identifier === "47 Hz",
  )!;
  assert.equal(valueAt("speaker_landscape_1", sib), "140");
  assert.equal(valueAt("speaker_landscape_15", sib), "0");
  // Imported center-level differences are preserved as well.
  const harm = info.fields.find((field) => field.tag === "virtual-bass-harmgains")!;
  const regEnable = info.fields.find((field) => field.tag === "regulator-enable")!;
  assert.equal(valueAt("speaker_landscape_7", harm), "30,96,64,32,0,0,0,0,0");
  assert.equal(valueAt("speaker_landscape_7", regEnable), "false");
  // Fields without imported differences still follow the base value.
  const angle = info.fields.find((field) => field.tag === "virtualizer-front-speaker-angle")!;
  assert.equal(draft.levelOverrides[1]?.[angle.key], undefined);
  assert.equal(valueAt("speaker_landscape_1", angle), "18");
  assert.equal(valueAt("speaker_landscape_15", angle), "18");
  // Fields absent in the original variants stay absent unless a rule is set.
  const speakerDist = info.fields.find((field) => field.tag === "regulator-speaker-dist-enable")!;
  const level6 = tunings.find((t) => getAttr(t, "name") === "speaker_landscape_6")!;
  const level15 = tunings.find((t) => getAttr(t, "name") === "speaker_landscape_15")!;
  assert.equal(resolveElementPath(level6, speakerDist.path), null);
  assert.ok(resolveElementPath(level15, speakerDist.path));

  // Device ids follow the inferred template and single device_id convention.
  for (const level of LEVELS) {
    const tuning = tunings.find((t) => getAttr(t, "name") === `speaker_landscape_${level}`)!;
    const devices = elementChildren(tuning, "device_id");
    assert.equal(devices.length, 1);
    assert.equal(getAttr(devices[0], "id"), `speaker_${level}`);
    assert.equal(getAttr(devices[0], "endpoint_port"), "internal_speaker");
  }

  // Generated series blocks are consistently formatted.
  assert.ok(result.xml.includes('    <device_id id="speaker_1" endpoint_port="internal_speaker"/>\n    <data>'));
  // Other tunings are preserved verbatim.
  assert.equal(
    result.xml.slice(result.xml.indexOf('  <tuning name="speaker_portrait"')),
    sampleText.slice(sampleText.indexOf('  <tuning name="speaker_portrait"')),
  );
});

test("function rules, vector rules and boolean rules generate correctly", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const harm = info.fields.find((field) => field.tag === "virtual-bass-harmgains")!;
  const regEnable = info.fields.find((field) => field.tag === "regulator-enable")!;
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;

  draft.ruleInputs[harm.key] = "base.map((v, i) => i === 0 ? Math.max(0, v - (level - 7) * 6) : v)";
  draft.ruleInputs[regEnable.key] = "level <= 5";
  draft.ruleInputs[boost.key] = "base + 1";

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  // The function rule for boost changes level 7 too -> warning.
  assert.ok(result.warnings.some((warning) => warning.message.includes("L7")));

  const outDoc = parseXml(result.xml);
  const root = findRootElement(outDoc)!;
  const tuning = (name: string) =>
    elementChildren(root, "tuning").find((t) => getAttr(t, "name") === name)!;
  const valueAt = (name: string, field: (typeof info.fields)[number]) =>
    getAttr(resolveElementPath(tuning(name), field.path)!, field.attr);

  assert.equal(valueAt("speaker_landscape_7", boost), "85");
  assert.equal(valueAt("speaker_landscape_8", harm), "26,96,64,32,0,0,0,0,0");
  assert.equal(valueAt("speaker_landscape_15", harm), "0,96,64,32,0,0,0,0,0");
  assert.equal(valueAt("speaker_landscape_5", regEnable), "true");
  assert.equal(valueAt("speaker_landscape_6", regEnable), "false");
  assert.equal(valueAt("speaker_landscape_15", regEnable), "false");
});

test("disabled generation keeps existing variants untouched while editing base", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  draft.enabled = false;
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;
  draft.baseValues[boost.key] = "99";
  draft.ruleInputs[boost.key] = "-10";

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0);
  assert.ok(result.warnings.some((warning) => warning.message.includes("未启用")));
  const outDoc = parseXml(result.xml);
  const outText = serializeXml(outDoc);
  const base = elementChildren(findRootElement(outDoc)!, "tuning").find(
    (t) => getAttr(t, "name") === "speaker_landscape",
  )!;
  assert.equal(getAttr(resolveElementPath(base, boost.path)!, boost.attr), "99");
  assert.equal(
    outText.slice(outText.indexOf('  <tuning name="speaker_landscape_15"')),
    sampleText.slice(sampleText.indexOf('  <tuning name="speaker_landscape_15"')),
  );
});

test("generation reports rule/template/base errors and still round-trips XML", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;
  const harm = info.fields.find((field) => field.tag === "virtual-bass-harmgains")!;
  draft.ruleInputs[boost.key] = "base -";
  draft.baseValues[harm.key] = "1,2,3";
  draft.deviceIdTemplate = "speaker_static";

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  const kinds = result.errors.map((issue) => issue.kind);
  assert.ok(kinds.includes("rule"));
  assert.ok(kinds.includes("base"));
  assert.ok(kinds.includes("template"));
  assert.equal(parseXml(result.xml).children.length > 0, true);
  assert.equal(serializeXml(parseXml(result.xml)), result.xml);
});

test("no rules generates fifteen copies of the base when enabled (no imported values)", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;
  draft.baseValues[boost.key] = "90";
  draft.levelOverrides = {};

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0);
  assert.ok(result.warnings.some((warning) => warning.message.includes("尚未设置")));
  const outDoc = parseXml(result.xml);
  const tunings = elementChildren(findRootElement(outDoc)!, "tuning");
  for (const level of LEVELS) {
    const tuning = tunings.find(
      (t) => getAttr(t, "name") === `speaker_landscape_${level}`,
    )!;
    const data = elementChildren(tuning, "data")[0];
    assert.ok(data);
    assert.equal(getAttr(resolveElementPath(tuning, boost.path)!, boost.attr), "90");
  }
});

test("importing a file loads existing _1.._15 values into the draft and evaluation", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = createInitialDraft(info);
  const gainLeft47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left" && field.identifier === "47 Hz",
  )!;
  const gainRight47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_right" && field.identifier === "47 Hz",
  )!;
  const gainRight469 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_right" && field.identifier === "469 Hz",
  )!;
  const harm = info.fields.find((field) => field.tag === "virtual-bass-harmgains")!;
  const regEnable = info.fields.find((field) => field.tag === "regulator-enable")!;
  const angle = info.fields.find((field) => field.tag === "virtualizer-front-speaker-angle")!;

  // Analysis captures the differences from all 15 imported variants.
  assert.equal(info.variantValues[1]?.[gainLeft47.key], "140");
  assert.equal(info.variantValues[15]?.[gainLeft47.key], "0");
  assert.equal(info.variantValues[7]?.[harm.key], "30,96,64,32,0,0,0,0,0");
  assert.equal(info.variantValues[7]?.[regEnable.key], "false");
  assert.equal(info.variantValues[7]?.[angle.key], undefined);
  assert.equal(info.variantMissingFields[6]?.length, 5);
  assert.equal(draft.levelOverrides[1]?.[gainLeft47.key], "140");
  assert.equal(draft.levelOverrides[15]?.[gainRight47.key], "0");

  // Evaluation shows imported per-level values when no rule is set.
  const evaluation = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs, draft.levelOverrides);
  assert.equal(evaluation.levels[1].values[gainLeft47.key], "140");
  assert.equal(evaluation.levels[15].values[gainLeft47.key], "0");
  assert.equal(evaluation.levels[7].values[gainRight469.key], "-70");
  assert.equal(evaluation.levels[7].values[harm.key], "30,96,64,32,0,0,0,0,0");
  assert.equal(evaluation.levels[7].values[regEnable.key], "false");
  assert.equal(evaluation.levels[7].values[angle.key], "18");
  assert.equal(evaluation.levels[7].values[gainRight47.key], "50");
  // L7 equals the base value (50), so only the other 14 levels are imported overrides.
  assert.equal(evaluation.byField[gainLeft47.key].importedLevels.length, 14);
  assert.ok(!evaluation.byField[gainLeft47.key].importedLevels.includes(7));
  assert.deepEqual(evaluation.byField[angle.key].importedLevels, []);
  // Center-level differences caused by imported data are tracked separately from functions.
  assert.equal(evaluation.centerOverriddenKeys.length, 0);
  assert.equal(evaluation.centerImportedKeys.length, 5);
  assert.ok(evaluation.centerImportedKeys.includes(harm.key));
  assert.ok(evaluation.centerImportedKeys.includes(regEnable.key));
  assert.ok(!evaluation.centerImportedKeys.includes(angle.key));
  assert.ok(!evaluation.centerImportedKeys.includes(gainLeft47.key));
});

test("saving without rules preserves imported _1.._15 values and variant structure", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const gainLeft47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left" && field.identifier === "47 Hz",
  )!;
  const harm = info.fields.find((field) => field.tag === "virtual-bass-harmgains")!;
  const regEnable = info.fields.find((field) => field.tag === "regulator-enable")!;
  const speakerDist = info.fields.find((field) => field.tag === "regulator-speaker-dist-enable")!;

  // No rules at all, generation enabled -> previously edited values must survive.
  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.ok(!result.warnings.some((warning) => warning.message.includes("尚未设置")));

  const outDoc = parseXml(result.xml);
  const tunings = elementChildren(findRootElement(outDoc)!, "tuning");
  const tuning = (name: string) =>
    tunings.find((t) => getAttr(t, "name") === name)!;
  const valueAt = (name: string, field: (typeof info.fields)[number]) =>
    getAttr(resolveElementPath(tuning(name), field.path)!, field.attr);

  assert.equal(valueAt("speaker_landscape_1", gainLeft47), "140");
  assert.equal(valueAt("speaker_landscape_7", gainLeft47), "50");
  assert.equal(valueAt("speaker_landscape_15", gainLeft47), "0");
  assert.equal(valueAt("speaker_landscape_7", harm), "30,96,64,32,0,0,0,0,0");
  assert.equal(valueAt("speaker_landscape_7", regEnable), "false");
  // Missing fields stay missing in levels 6..14 (unless a rule is set).
  assert.equal(resolveElementPath(tuning("speaker_landscape_6"), speakerDist.path), null);
  assert.equal(resolveElementPath(tuning("speaker_landscape_14"), speakerDist.path), null);
  // Levels that had these fields in the original file keep them.
  assert.ok(resolveElementPath(tuning("speaker_landscape_1"), speakerDist.path));
  assert.ok(resolveElementPath(tuning("speaker_landscape_5"), speakerDist.path));
  assert.ok(resolveElementPath(tuning("speaker_landscape_15"), speakerDist.path));
});

test("rule overrides imported values and clearing the rule restores them", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const gainLeft47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left" && field.identifier === "47 Hz",
  )!;
  const gainRight47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_right" && field.identifier === "47 Hz",
  )!;
  const speakerDist = info.fields.find((field) => field.tag === "regulator-speaker-dist-enable")!;

  draft.ruleInputs[gainLeft47.key] = "-5";
  draft.ruleInputs[speakerDist.key] = "base";
  const evaluation = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs, draft.levelOverrides);
  // Rule wins over imported values for the ruled field.
  assert.equal(evaluation.levels[1].values[gainLeft47.key], "80");
  assert.equal(evaluation.levels[15].values[gainLeft47.key], "10");
  assert.deepEqual(evaluation.byField[gainLeft47.key].importedLevels, []);
  // Other fields keep their imported values.
  assert.equal(evaluation.levels[1].values[gainRight47.key], "140");
  assert.equal(evaluation.levels[15].values[gainRight47.key], "0");

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  const outDoc = parseXml(result.xml);
  const tunings = elementChildren(findRootElement(outDoc)!, "tuning");
  const tuning = (name: string) => tunings.find((t) => getAttr(t, "name") === name)!;
  const valueAt = (name: string, field: (typeof info.fields)[number]) =>
    getAttr(resolveElementPath(tuning(name), field.path)!, field.attr);

  assert.equal(valueAt("speaker_landscape_1", gainLeft47), "80");
  assert.equal(valueAt("speaker_landscape_15", gainLeft47), "10");
  assert.equal(valueAt("speaker_landscape_1", gainRight47), "140");
  // A ruled field that was missing in levels 6..14 is now written there.
  assert.equal(valueAt("speaker_landscape_6", speakerDist), "true");

  // Clearing the rule brings the imported values back (and the field missing in 6..14).
  delete draft.ruleInputs[gainLeft47.key];
  delete draft.ruleInputs[speakerDist.key];
  const restored = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs, draft.levelOverrides);
  assert.equal(restored.levels[1].values[gainLeft47.key], "140");
  assert.equal(restored.levels[15].values[gainLeft47.key], "0");
});

test("clearing imported overrides makes unruled levels follow the base value", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const gainLeft47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left" && field.identifier === "47 Hz",
  )!;
  const harm = info.fields.find((field) => field.tag === "virtual-bass-harmgains")!;

  // Simulate clearImportedValues for these two fields.
  for (const level of LEVELS) {
    delete draft.levelOverrides[level]?.[gainLeft47.key];
    delete draft.levelOverrides[level]?.[harm.key];
  }
  draft.baseValues[gainLeft47.key] = "55";

  const evaluation = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs, draft.levelOverrides);
  for (const level of LEVELS) {
    assert.equal(evaluation.levels[level].values[gainLeft47.key], "55");
    assert.equal(evaluation.levels[level].values[harm.key], "32,96,64,32,0,0,0,0,0");
  }
  assert.deepEqual(evaluation.byField[gainLeft47.key].importedLevels, []);
  assert.equal(evaluation.centerImportedKeys.includes(harm.key), false);

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  const outDoc = parseXml(result.xml);
  const tuning = elementChildren(findRootElement(outDoc)!, "tuning").find(
    (t) => getAttr(t, "name") === "speaker_landscape_15",
  )!;
  assert.equal(getAttr(resolveElementPath(tuning, gainLeft47.path)!, gainLeft47.attr), "55");
  // Other fields still keep their imported overrides.
  const gainRight47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_right" && field.identifier === "47 Hz",
  )!;
  assert.equal(getAttr(resolveElementPath(tuning, gainRight47.path)!, gainRight47.attr), "0");
});

test("each base tuning can own an independent generated series", () => {
  const { analysis, doc, drafts } = loadSample();
  const portrait = analysis.infoMap.speaker_portrait;
  const pDraft = drafts.speaker_portrait;
  pDraft.enabled = true;
  pDraft.deviceIdTemplate = "speaker_portrait_{level}";
  const field = portrait.fields.find((f) => f.tag === "bass-enhancer-boost")!;
  pDraft.baseValues[field.key] = "100";
  pDraft.ruleInputs[field.key] = "-10";

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.stats.tuningCount, 34); // 19 + 15 new portrait levels
  const outDoc = parseXml(result.xml);
  const names = elementChildren(findRootElement(outDoc)!, "tuning").map((t) => getAttr(t, "name"));
  assert.equal(names[0], "speaker_landscape");
  assert.equal(names[16], "speaker_portrait");
  assert.equal(names[17], "speaker_portrait_15");
  assert.equal(names[31], "speaker_portrait_1");
  assert.equal(names[32], "headphone");
  assert.equal(names[33], "unknown");
});

test("batch scopes resolve predictable field sets", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  assert.equal(resolveBatchScope("optimizer_all", info.fields, []).length, 40);
  assert.equal(resolveBatchScope("optimizer_gain_left", info.fields, []).length, 20);
  assert.equal(resolveBatchScope("optimizer_gain_right", info.fields, []).length, 20);
  assert.equal(resolveBatchScope("regulator_threshold_low", info.fields, []).length, 20);
  assert.equal(resolveBatchScope("bool", info.fields, []).length, 30);
  assert.equal(resolveBatchScope("bass_gains", info.fields, []).length, 7);
  const selected = [info.fields[0].key, info.fields[3].key];
  assert.equal(resolveBatchScope("selected", info.fields, selected).length, 2);
  assert.equal(resolveBatchScope("numeric", info.fields, []).length > 40, true);
});

test("rules, template and enabled flag are embedded in saved XML and restored on import", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const gainLeft47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left" && field.identifier === "47 Hz",
  )!;
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;
  // Expression with "--" verifies the Base64 comment encoding is comment-safe.
  draft.ruleInputs[gainLeft47.key] = "-5";
  draft.ruleInputs[boost.key] = "base - -2 * (level - 7)";
  draft.deviceIdTemplate = "speaker_v{level}";
  // Also persist a rule on a second base tuning.
  const portrait = analysis.infoMap.speaker_portrait;
  const pDraft = drafts.speaker_portrait;
  pDraft.enabled = true;
  pDraft.ruleInputs[portrait.fields[0].key] = "base";

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.xml.split(EDITOR_META_PREFIX).length - 1, 1);
  assert.ok(result.xml.includes(`<!--${EDITOR_META_PREFIX}`));

  const savedDoc = parseXml(result.xml);
  const meta = extractEditorMeta(savedDoc);
  assert.ok(meta);
  assert.equal(countMetaRules(meta), 3);
  assert.deepEqual(meta.tunings.speaker_landscape.ruleInputs[gainLeft47.key], "-5");
  assert.deepEqual(meta.tunings.speaker_landscape.ruleInputs[boost.key], "base - -2 * (level - 7)");
  assert.equal(meta.tunings.speaker_landscape.deviceIdTemplate, "speaker_v{level}");
  assert.equal(meta.tunings.speaker_portrait.enabled, true);
  assert.equal(meta.tunings.speaker_portrait.ruleInputs[portrait.fields[0].key], "base");
  // Tunings without rules or custom settings are not stored in the comment.
  assert.equal(meta.tunings.headphone, undefined);

  // Simulate reopening the saved file: drafts restored with the same rules.
  const reopened = analyzeDocument(savedDoc, result.xml);
  const restored: Record<string, TuningDraft> = {};
  for (const item of reopened.infos) {
    restored[item.name] = applyEditorMeta(createInitialDraft(item), item, meta);
  }
  const restoredLandscape = restored.speaker_landscape;
  assert.equal(restoredLandscape.ruleInputs[gainLeft47.key], "-5");
  assert.equal(restoredLandscape.ruleInputs[boost.key], "base - -2 * (level - 7)");
  assert.equal(restoredLandscape.deviceIdTemplate, "speaker_v{level}");
  assert.equal(restored.speaker_portrait.ruleInputs[portrait.fields[0].key], "base");
  assert.equal(restored.speaker_portrait.enabled, true);

  // Evaluation with restored rules matches the generated values.
  const before = evaluateFields(info.fields, draft.baseValues, draft.ruleInputs, draft.levelOverrides);
  const after = evaluateFields(
    reopened.infoMap.speaker_landscape.fields,
    restoredLandscape.baseValues,
    restoredLandscape.ruleInputs,
    restoredLandscape.levelOverrides,
  );
  for (const level of LEVELS) {
    assert.equal(after.levels[level].values[gainLeft47.key], before.levels[level].values[gainLeft47.key]);
    assert.equal(after.levels[level].values[boost.key], before.levels[level].values[boost.key]);
  }

  // Saving the reopened document again keeps exactly one meta comment.
  const again = generateDaxDocument(savedDoc, restored, reopened.infoMap, reopened.eol);
  assert.equal(again.errors.length, 0, JSON.stringify(again.errors));
  assert.equal(again.xml.split(EDITOR_META_PREFIX).length - 1, 1);
  assert.equal(again.xml, result.xml);
});

test("meta comment is omitted when nothing custom is saved, and cleared when rules are removed", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;

  // Default draft: byte-identical to the original file, no meta comment.
  const plain = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(plain.errors.length, 0, JSON.stringify(plain.errors));
  assert.ok(!plain.xml.includes(EDITOR_META_PREFIX));
  assert.equal(plain.xml, sampleText);

  // Add a rule -> comment appears.
  draft.ruleInputs[boost.key] = "-10";
  const withRule = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.ok(withRule.xml.includes(EDITOR_META_PREFIX));

  // Remove the rule -> comment is removed again and output returns to the original.
  delete draft.ruleInputs[boost.key];
  const cleaned = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.ok(!cleaned.xml.includes(EDITOR_META_PREFIX));
  assert.equal(cleaned.xml, sampleText);
});

test("disabled generation and custom template round-trip through editor meta", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const gainLeft47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left" && field.identifier === "47 Hz",
  )!;
  draft.enabled = false;
  draft.deviceIdTemplate = "speaker_v{level}";
  draft.ruleInputs[gainLeft47.key] = "-5";

  const result = generateDaxDocument(doc, drafts, analysis.infoMap, analysis.eol);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  const savedDoc = parseXml(result.xml);
  const meta = extractEditorMeta(savedDoc);
  assert.ok(meta);
  assert.equal(meta.tunings.speaker_landscape.enabled, false);
  assert.equal(meta.tunings.speaker_landscape.deviceIdTemplate, "speaker_v{level}");
  // Generation was disabled: existing variants stay untouched.
  assert.ok(result.xml.includes(sampleText.slice(sampleText.indexOf('  <tuning name="speaker_landscape_15"'), sampleText.indexOf('  <tuning name="speaker_portrait"'))));

  const reopened = analyzeDocument(savedDoc, result.xml);
  const restored = applyEditorMeta(createInitialDraft(reopened.infoMap.speaker_landscape), reopened.infoMap.speaker_landscape, meta);
  assert.equal(restored.enabled, false);
  assert.equal(restored.deviceIdTemplate, "speaker_v{level}");
  assert.equal(restored.ruleInputs[gainLeft47.key], "-5");
});

test("malformed or unknown editor meta is ignored safely", () => {
  assert.equal(decodeEditorMeta("just a comment"), null);
  assert.equal(decodeEditorMeta(`${EDITOR_META_PREFIX}%%%not-base64%%%`), null);
  assert.equal(decodeEditorMeta(`${EDITOR_META_PREFIX}${btoa("not json")}`), null);

  const wrongVersion = encodeEditorMeta({ version: 99 as 1, tunings: {} });
  assert.equal(decodeEditorMeta(`${EDITOR_META_PREFIX}${wrongVersion}`), null);

  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = createInitialDraft(info);
  const baseSnapshot = stableDraftsSnapshot({ speaker_landscape: draft });

  // Unknown field keys and unknown tuning names are ignored.
  const encoded = encodeEditorMeta({
    version: 1,
    tunings: {
      speaker_landscape: {
        enabled: true,
        deviceIdTemplate: "speaker_{level}",
        ruleInputs: { "data[0]/does-not-exist[0]@value": "-5" },
      },
      unknown_tuning: {
        enabled: false,
        deviceIdTemplate: "x_{level}",
        ruleInputs: {},
      },
    },
  });
  const meta = decodeEditorMeta(`${EDITOR_META_PREFIX}${encoded}`);
  assert.ok(meta);
  applyEditorMeta(draft, info, meta);
  assert.equal(stableDraftsSnapshot({ speaker_landscape: draft }), baseSnapshot);

  // null meta leaves the draft untouched.
  const untouched = applyEditorMeta(createInitialDraft(info), info, null);
  assert.equal(stableDraftsSnapshot({ speaker_landscape: untouched }), baseSnapshot);
});

test("draft clone and dirty snapshot include imported level overrides", () => {
  const { analysis } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = createInitialDraft(info);
  const copy = cloneDraft(draft);
  assert.deepEqual(copy, draft);

  const before = stableDraftsSnapshot({ speaker_landscape: draft });
  const gainLeft47 = info.fields.find(
    (field) => field.tag === "band_optimizer" && field.attr === "gain_left" && field.identifier === "47 Hz",
  )!;
  delete copy.levelOverrides[1][gainLeft47.key];
  // cloneDraft must be a deep copy: the original draft is untouched.
  assert.equal(draft.levelOverrides[1][gainLeft47.key], "140");
  const after = stableDraftsSnapshot({ speaker_landscape: copy });
  assert.notEqual(before, after);
});

test("cloning preserves the original document", () => {
  const doc = parseXml(sampleText);
  const copy = cloneDocument(doc);
  const root = findRootElement(copy)!;
  root.children = [];
  assert.equal(serializeXml(doc), sampleText);
});
