import { isWhitespaceText, type XmlDocument, type XmlNode } from "./xml.ts";
import type { TuningDraft, TuningInfo } from "./dax.ts";

/**
 * Editor state (transformation rules, device id template, series generation
 * switch) is persisted inside the saved XML as a single top-level comment:
 *
 *   <!--dolby-dax-editor-meta:BASE64-->
 *
 * Comments are ignored by Dolby's parser, and Base64 avoids any XML comment
 * restrictions (such as "--" inside function expressions).
 */

export const EDITOR_META_PREFIX = "dolby-dax-editor-meta:";
export const EDITOR_META_VERSION = 1;

export interface TuningEditorMeta {
  enabled: boolean;
  deviceIdTemplate: string;
  ruleInputs: Record<string, string>;
}

export interface EditorMeta {
  version: number;
  tunings: Record<string, TuningEditorMeta>;
}

/**
 * Collects editor state that cannot be reconstructed from the generated XML
 * values alone. Returns null when every tuning matches the defaults, so files
 * without rules stay clean and byte-identical to their original content.
 */
export function buildEditorMeta(
  drafts: Record<string, TuningDraft>,
  infoMap: Record<string, TuningInfo>,
): EditorMeta | null {
  const tunings: Record<string, TuningEditorMeta> = {};
  for (const info of Object.values(infoMap)) {
    const draft = drafts[info.name];
    if (!draft) continue;

    const ruleInputs: Record<string, string> = {};
    for (const [key, raw] of Object.entries(draft.ruleInputs)) {
      const trimmed = raw.trim();
      if (trimmed !== "") ruleInputs[key] = trimmed;
    }

    const hasRules = Object.keys(ruleInputs).length > 0;
    const customTemplate = draft.deviceIdTemplate !== info.defaultDeviceIdTemplate;
    const customEnabled = draft.enabled !== info.defaultEnabled;
    if (!hasRules && !customTemplate && !customEnabled) continue;

    tunings[info.name] = {
      enabled: draft.enabled,
      deviceIdTemplate: draft.deviceIdTemplate,
      ruleInputs,
    };
  }
  if (Object.keys(tunings).length === 0) return null;
  return { version: EDITOR_META_VERSION, tunings };
}

export function encodeEditorMeta(meta: EditorMeta): string {
  const json = JSON.stringify(meta);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeEditorMeta(commentValue: string): EditorMeta | null {
  if (!commentValue.startsWith(EDITOR_META_PREFIX)) return null;
  const payload = commentValue.slice(EDITOR_META_PREFIX.length).trim();
  if (!payload) return null;
  try {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object") return null;
    const raw = parsed as { version?: unknown; tunings?: unknown };
    if (raw.version !== EDITOR_META_VERSION) return null;
    if (!raw.tunings || typeof raw.tunings !== "object") return null;

    const tunings: Record<string, TuningEditorMeta> = {};
    for (const [name, value] of Object.entries(raw.tunings as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const entry = value as { enabled?: unknown; deviceIdTemplate?: unknown; ruleInputs?: unknown };
      const ruleInputs: Record<string, string> = {};
      if (entry.ruleInputs && typeof entry.ruleInputs === "object") {
        for (const [key, rule] of Object.entries(entry.ruleInputs as Record<string, unknown>)) {
          if (typeof rule === "string" && rule.trim() !== "") ruleInputs[key] = rule;
        }
      }
      tunings[name] = {
        enabled: typeof entry.enabled === "boolean" ? entry.enabled : true,
        deviceIdTemplate: typeof entry.deviceIdTemplate === "string" ? entry.deviceIdTemplate : "",
        ruleInputs,
      };
    }
    return { version: EDITOR_META_VERSION, tunings };
  } catch {
    return null;
  }
}

export function extractEditorMeta(doc: XmlDocument): EditorMeta | null {
  for (const node of doc.children) {
    if (node.type !== "comment") continue;
    const meta = decodeEditorMeta(node.value);
    if (meta) return meta;
  }
  return null;
}

/** Removes any existing editor-meta comment (and its indentation/newline) from the document. */
export function stripEditorMeta(doc: XmlDocument): void {
  const next: XmlNode[] = [];
  for (let index = 0; index < doc.children.length; index++) {
    const node = doc.children[index];
    if (node.type === "comment" && node.value.startsWith(EDITOR_META_PREFIX)) {
      const following = doc.children[index + 1];
      if (
        following &&
        following.type === "text" &&
        following.value.trim() === "" &&
        following.value.includes("\n")
      ) {
        index++;
      } else if (next.length > 0 && isWhitespaceText(next[next.length - 1])) {
        next.pop();
      }
      continue;
    }
    next.push(node);
  }
  doc.children = next;
}

/** Replaces any previous editor-meta comment with a fresh one right before the root element. */
export function insertEditorMeta(doc: XmlDocument, meta: EditorMeta, eol: string): void {
  stripEditorMeta(doc);
  const comment: XmlNode = {
    type: "comment",
    value: `${EDITOR_META_PREFIX}${encodeEditorMeta(meta)}`,
  };
  const rootIndex = doc.children.findIndex((node) => node.type === "element");
  if (rootIndex === -1) {
    doc.children.push(comment, { type: "text", value: eol });
    return;
  }
  doc.children.splice(rootIndex, 0, comment, { type: "text", value: eol });
}

/** Restores saved editor state onto a freshly created draft. */
export function applyEditorMeta(
  draft: TuningDraft,
  info: TuningInfo,
  meta: EditorMeta | null,
): TuningDraft {
  const saved = meta?.tunings[info.name];
  if (!saved) return draft;
  const validKeys = new Set(info.fields.map((field) => field.key));
  draft.enabled = saved.enabled;
  if (saved.deviceIdTemplate.trim() !== "") draft.deviceIdTemplate = saved.deviceIdTemplate;
  for (const [key, value] of Object.entries(saved.ruleInputs)) {
    if (validKeys.has(key) && value.trim() !== "") draft.ruleInputs[key] = value;
  }
  return draft;
}

export function countMetaRules(meta: EditorMeta | null): number {
  if (!meta) return 0;
  let count = 0;
  for (const entry of Object.values(meta.tunings)) count += Object.keys(entry.ruleInputs).length;
  return count;
}
