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

  // Enabled with no rules -> advisory warning only.
  let issues = collectDraftIssues(info, draft);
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
  // Unruled fields are inherited from base on every level.
  const sib = info.fields.find(
    (field) => field.attr === "gain_right" && field.identifier === "47 Hz",
  )!;
  assert.equal(valueAt("speaker_landscape_1", sib), "50");
  assert.equal(valueAt("speaker_landscape_15", sib), "50");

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

test("no rules generates fifteen copies of the base when enabled", () => {
  const { analysis, doc, drafts } = loadSample();
  const info = analysis.infoMap.speaker_landscape;
  const draft = drafts.speaker_landscape;
  const boost = info.fields.find((field) => field.tag === "bass-enhancer-boost")!;
  draft.baseValues[boost.key] = "90";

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
  assert.equal(resolveBatchScope("optimizer_gain_left", info.fields, []).length, 20);
  assert.equal(resolveBatchScope("optimizer_gain_right", info.fields, []).length, 20);
  assert.equal(resolveBatchScope("regulator_threshold_low", info.fields, []).length, 20);
  assert.equal(resolveBatchScope("bool", info.fields, []).length, 30);
  assert.equal(resolveBatchScope("bass_gains", info.fields, []).length, 7);
  const selected = [info.fields[0].key, info.fields[3].key];
  assert.equal(resolveBatchScope("selected", info.fields, selected).length, 2);
  assert.equal(resolveBatchScope("numeric", info.fields, []).length > 40, true);
});

test("cloning preserves the original document", () => {
  const doc = parseXml(sampleText);
  const copy = cloneDocument(doc);
  const root = findRootElement(copy)!;
  root.children = [];
  assert.equal(serializeXml(doc), sampleText);
});
