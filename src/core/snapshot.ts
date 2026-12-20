import type { TuningDraft } from "./dax.ts";

/**
 * Stable JSON representation of all drafts. Property order inside dynamically
 * built records is normalised so that adding and removing a rule returns to
 * the exact "clean" state.
 */
export function stableDraftsSnapshot(drafts: Record<string, TuningDraft>): string {
  const names = Object.keys(drafts).sort();
  return JSON.stringify(
    names.map((name) => {
      const draft = drafts[name];
      return {
        name,
        enabled: draft.enabled,
        deviceIdTemplate: draft.deviceIdTemplate,
        baseValues: sortedRecord(draft.baseValues),
        ruleInputs: sortedRecord(draft.ruleInputs),
        levelOverrides: sortedLevelOverrides(draft.levelOverrides),
      };
    }),
  );
}

function sortedRecord(record: Record<string, string>): [string, string][] {
  return Object.keys(record)
    .sort()
    .map((key) => [key, record[key]]);
}

function sortedLevelOverrides(
  overrides: Record<number, Record<string, string>>,
): [number, [string, string][]][] {
  return Object.keys(overrides)
    .map(Number)
    .filter((level) => Number.isFinite(level))
    .sort((a, b) => a - b)
    .map((level) => [level, sortedRecord(overrides[level])]);
}

export function cloneDraft(draft: TuningDraft): TuningDraft {
  const levelOverrides: Record<number, Record<string, string>> = {};
  for (const [level, values] of Object.entries(draft.levelOverrides)) {
    levelOverrides[Number(level)] = { ...values };
  }
  return {
    baseValues: { ...draft.baseValues },
    ruleInputs: { ...draft.ruleInputs },
    levelOverrides,
    enabled: draft.enabled,
    deviceIdTemplate: draft.deviceIdTemplate,
  };
}

export function cloneDrafts(drafts: Record<string, TuningDraft>): Record<string, TuningDraft> {
  const out: Record<string, TuningDraft> = {};
  for (const [name, draft] of Object.entries(drafts)) out[name] = cloneDraft(draft);
  return out;
}
