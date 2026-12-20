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
      };
    }),
  );
}

function sortedRecord(record: Record<string, string>): [string, string][] {
  return Object.keys(record)
    .sort()
    .map((key) => [key, record[key]]);
}

export function cloneDraft(draft: TuningDraft): TuningDraft {
  return {
    baseValues: { ...draft.baseValues },
    ruleInputs: { ...draft.ruleInputs },
    enabled: draft.enabled,
    deviceIdTemplate: draft.deviceIdTemplate,
  };
}

export function cloneDrafts(drafts: Record<string, TuningDraft>): Record<string, TuningDraft> {
  const out: Record<string, TuningDraft> = {};
  for (const [name, draft] of Object.entries(drafts)) out[name] = cloneDraft(draft);
  return out;
}
