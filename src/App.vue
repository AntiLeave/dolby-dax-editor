<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import sampleXml from "./assets/dax-default.xml?raw";
import ChannelCalibration from "./components/ChannelCalibration.vue";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import FieldEditor from "./components/FieldEditor.vue";
import FrequencyChart from "./components/FrequencyChart.vue";
import Icon from "./components/Icon.vue";
import LevelPreview from "./components/LevelPreview.vue";
import RulePanel from "./components/RulePanel.vue";
import Sidebar from "./components/Sidebar.vue";
import TargetCalibration from "./components/TargetCalibration.vue";
import ToastHost from "./components/ToastHost.vue";
import XmlPreview from "./components/XmlPreview.vue";
import { askConfirm } from "./composables/confirm";
import { showToast } from "./composables/toast";
import {
  LEVELS,
  LEVEL_CENTER,
  analyzeDocument,
  collectDraftIssues,
  createInitialDraft,
  evaluateFields,
  generateDaxDocument,
} from "./core/dax";
import { applyEditorMeta, countMetaRules, extractEditorMeta } from "./core/editorMeta";
import { cloneDraft, cloneDrafts, stableDraftsSnapshot } from "./core/snapshot";
import type { DocumentAnalysis, TuningDraft } from "./core/dax";
import { parseXml, type XmlDocument } from "./core/xml";
import { openXmlFile, saveXmlFile, supportsFileSystemAccess } from "./services/file";

type TabId = "edit" | "curve" | "calibrate" | "target" | "levels" | "xml";

const TABS: { id: TabId; label: string; icon: string }[] = [
  { id: "edit", label: "基准编辑", icon: "sliders" },
  { id: "curve", label: "频率曲线", icon: "wave" },
  { id: "calibrate", label: "声道校准", icon: "mic" },
  { id: "target", label: "频率校准", icon: "target" },
  { id: "levels", label: "级别总览", icon: "layers" },
  { id: "xml", label: "XML 输出", icon: "code" },
];

const originalDoc = shallowRef<XmlDocument | null>(null);
const analysis = shallowRef<DocumentAnalysis | null>(null);
const drafts = ref<Record<string, TuningDraft>>({});
const initialDrafts = shallowRef<Record<string, TuningDraft>>({});
const initialSnapshot = ref("");

const selectedName = ref<string | null>(null);
const previewLevel = ref(LEVEL_CENTER);
const activeTab = ref<TabId>("edit");
const selectedKeys = ref<string[]>([]);
const focusedKey = ref<string | null>(null);

const fileHandle = shallowRef<FileSystemFileHandle | null>(null);
const fileName = ref("");
const fileSource = ref<"file" | "sample" | null>(null);
const directFileAccess = supportsFileSystemAccess();
const busy = ref(false);
const dragActive = ref(false);

const mainScrollRef = ref<HTMLElement | null>(null);
let focusTimer: number | undefined;
let dragCounter = 0;

const infos = computed(() => analysis.value?.infos ?? []);
const infoMap = computed(() => analysis.value?.infoMap ?? {});
const selectedInfo = computed(() =>
  selectedName.value ? infoMap.value[selectedName.value] ?? null : null,
);
const selectedDraft = computed(() =>
  selectedName.value ? drafts.value[selectedName.value] ?? null : null,
);
const loaded = computed(() =>
  Boolean(originalDoc.value && analysis.value && selectedInfo.value && selectedDraft.value),
);

const evaluation = computed(() => {
  if (!selectedInfo.value || !selectedDraft.value) return null;
  return evaluateFields(
    selectedInfo.value.fields,
    selectedDraft.value.baseValues,
    selectedDraft.value.ruleInputs,
    selectedDraft.value.levelOverrides,
  );
});

const levelErrorCounts = computed<Record<number, number>>(() => {
  const counts: Record<number, number> = {};
  if (!evaluation.value) return counts;
  for (const level of LEVELS) {
    counts[level] = Object.keys(evaluation.value.levels[level].errors).length;
  }
  return counts;
});

const selectedIssues = computed(() => {
  if (!selectedInfo.value || !selectedDraft.value) return { errors: [], warnings: [] };
  return collectDraftIssues(selectedInfo.value, selectedDraft.value);
});

const isDirty = computed(
  () => loaded.value && stableDraftsSnapshot(drafts.value) !== initialSnapshot.value,
);

const dirtyNames = computed(() => {
  const names: string[] = [];
  for (const info of infos.value) {
    const draft = drafts.value[info.name];
    const initial = initialDrafts.value[info.name];
    if (!draft || !initial) continue;
    if (
      stableDraftsSnapshot({ [info.name]: draft }) !==
      stableDraftsSnapshot({ [info.name]: initial })
    ) {
      names.push(info.name);
    }
  }
  return names;
});

const canResetSelected = computed(() => {
  if (!selectedName.value) return false;
  return dirtyNames.value.includes(selectedName.value);
});

const fileChipTitle = computed(() => {
  if (!fileName.value) return "";
  if (fileHandle.value) return `${fileName.value} · 已连接本地文件，保存时直接写回`;
  return directFileAccess
    ? `${fileName.value} · 首次保存时选择保存位置，之后可直接写回`
    : `${fileName.value} · 当前浏览器不支持直接写回，保存时下载文件`;
});

/** Only evaluated when the XML tab is visible or the document is saved. */
const generationResult = computed(() => {
  if (!originalDoc.value || !analysis.value) return null;
  return generateDaxDocument(
    originalDoc.value,
    drafts.value,
    infoMap.value,
    analysis.value.eol,
  );
});

watch(
  [fileName, isDirty, loaded],
  () => {
    if (!loaded.value) {
      document.title = "Dolby DAX Editor";
      return;
    }
    document.title = `${isDirty.value ? "● " : ""}${fileName.value} — Dolby DAX Editor`;
  },
  { immediate: true },
);

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function loadText(
  text: string,
  name: string,
  source: "file" | "sample",
  handle: FileSystemFileHandle | null = null,
  notify = true,
): void {
  try {
    const doc = parseXml(text);
    const parsed = analyzeDocument(doc, text);
    if (parsed.infos.length === 0) {
      throw new Error("未找到可编辑的 <tuning> 调音节点");
    }

    const savedMeta = extractEditorMeta(doc);
    const initial: Record<string, TuningDraft> = {};
    for (const info of parsed.infos) {
      initial[info.name] = applyEditorMeta(createInitialDraft(info), info, savedMeta);
    }

    originalDoc.value = doc;
    analysis.value = parsed;
    drafts.value = cloneDrafts(initial);
    initialDrafts.value = cloneDrafts(initial);
    initialSnapshot.value = stableDraftsSnapshot(drafts.value);
    fileName.value = name;
    fileHandle.value = handle;
    fileSource.value = source;
    selectedName.value = parsed.infoMap.speaker_landscape
      ? "speaker_landscape"
      : parsed.infos[0].name;
    previewLevel.value = LEVEL_CENTER;
    activeTab.value = "edit";
    selectedKeys.value = [];
    focusedKey.value = null;

    if (notify) {
      let importedValueCount = 0;
      for (const info of parsed.infos) {
        for (const values of Object.values(info.variantValues)) {
          importedValueCount += Object.keys(values).length;
        }
      }
      const importNote =
        importedValueCount > 0 ? ` · 已导入 1–15 级 ${importedValueCount} 个字段值` : "";
      const restoredRules = countMetaRules(savedMeta);
      const ruleNote = restoredRules > 0 ? ` · 已恢复 ${restoredRules} 条规则` : "";
      showToast(
        `已载入 ${name} · ${parsed.infos.length} 个基准调音 / 共 ${parsed.tuningCount} 个调音${importNote}${ruleNote}`,
        "success",
      );
    }
  } catch (error) {
    showToast(`无法解析 DAX 文件：${errorText(error)}`, "error", 6500);
  }
}

async function handleOpen(): Promise<void> {
  if (busy.value) return;
  if (isDirty.value) {
    const confirmed = await askConfirm({
      title: "打开其他文件？",
      message: "当前文件有未保存的修改，打开其他文件将丢失这些修改。",
      confirmText: "继续打开",
      tone: "danger",
    });
    if (!confirmed) return;
  }
  busy.value = true;
  try {
    const file = await openXmlFile();
    if (!file) return;
    loadText(file.content, file.name, "file", file.handle);
  } catch (error) {
    showToast(`打开文件失败：${errorText(error)}`, "error", 6000);
  } finally {
    busy.value = false;
  }
}

async function handleSave(saveAs = false): Promise<void> {
  if (!originalDoc.value || !analysis.value || busy.value) return;
  const result = generateDaxDocument(
    originalDoc.value,
    drafts.value,
    infoMap.value,
    analysis.value.eol,
  );

  if (result.errors.length > 0) {
    const first = result.errors[0];
    const prefix = first.fieldLabel ? `${first.fieldLabel} · ` : "";
    showToast(
      `无法保存：存在 ${result.errors.length} 个错误（${prefix}${first.message}）`,
      "error",
      6500,
    );
    activeTab.value = "xml";
    return;
  }

  busy.value = true;
  try {
    const saved = await saveXmlFile(
      result.xml,
      fileName.value || "dax-edited.xml",
      fileHandle.value,
      saveAs,
    );
    if (!saved) return;

    // The saved output becomes the new in-memory baseline. This matters when
    // generation is toggled off later: existing generated levels are then
    // preserved from the last saved file instead of the originally opened one.
    const savedDoc = parseXml(result.xml);
    const savedAnalysis = analyzeDocument(savedDoc, result.xml);
    originalDoc.value = savedDoc;
    analysis.value = savedAnalysis;

    fileHandle.value = saved.handle;
    fileName.value = saved.name;
    fileSource.value = "file";
    initialDrafts.value = cloneDrafts(drafts.value);
    initialSnapshot.value = stableDraftsSnapshot(drafts.value);

    let savedRuleCount = 0;
    for (const draft of Object.values(drafts.value)) {
      savedRuleCount += Object.keys(draft.ruleInputs).length;
    }
    const ruleNote = savedRuleCount > 0 ? `（已随文件保存 ${savedRuleCount} 条规则）` : "";
    if (result.warnings.length > 0) {
      showToast(
        `已保存 ${saved.name}${ruleNote}，另有 ${result.warnings.length} 条提示可在 XML 输出中查看`,
        "success",
        4200,
      );
    } else {
      showToast(`已保存 ${saved.name}${ruleNote}`, "success");
    }
  } catch (error) {
    showToast(`保存失败：${errorText(error)}`, "error", 6500);
  } finally {
    busy.value = false;
  }
}

function selectTuning(name: string): void {
  if (selectedName.value === name) return;
  selectedName.value = name;
  previewLevel.value = LEVEL_CENTER;
  selectedKeys.value = [];
  focusedKey.value = null;
  if (mainScrollRef.value) mainScrollRef.value.scrollTop = 0;
}

function selectLevel(level: number): void {
  previewLevel.value = level;
  if (activeTab.value === "xml") activeTab.value = "edit";
}

function setTab(tab: TabId): void {
  activeTab.value = tab;
  if (mainScrollRef.value) mainScrollRef.value.scrollTop = 0;
}

function touchDraft(mutator: (draft: TuningDraft) => void): void {
  if (!selectedName.value) return;
  const draft = drafts.value[selectedName.value];
  if (!draft) return;
  mutator(draft);
}

function updateBase(key: string, value: string): void {
  touchDraft((draft) => {
    draft.baseValues[key] = value;
  });
}

function updateRule(key: string, value: string): void {
  touchDraft((draft) => {
    if (value.trim() === "") delete draft.ruleInputs[key];
    else draft.ruleInputs[key] = value;
  });
}

function applyBatch(keys: string[], ruleInput: string): void {
  if (keys.length === 0) return;
  const normalized = ruleInput.trim();
  touchDraft((draft) => {
    for (const key of keys) {
      if (!normalized) delete draft.ruleInputs[key];
      else draft.ruleInputs[key] = normalized;
    }
  });
  showToast(`已将规则 ${normalized} 应用到 ${keys.length} 个字段`, "success");
}

function clearRules(keys: string[]): void {
  if (keys.length === 0) return;
  touchDraft((draft) => {
    for (const key of keys) delete draft.ruleInputs[key];
  });
  showToast(`已清除 ${keys.length} 个字段的规则`, "info");
}

function removeRule(key: string): void {
  touchDraft((draft) => {
    delete draft.ruleInputs[key];
  });
}

async function clearImportedValues(keys: string[]): Promise<void> {
  if (!selectedName.value || !selectedDraft.value || keys.length === 0) return;
  const confirmed = await askConfirm({
    title: "清除导入值？",
    message: `将清除 ${keys.length} 个字段在 L1–L15 中来自导入文件的数值；未设置规则的字段会改为跟随基准值。`,
    confirmText: "清除导入值",
    tone: "danger",
  });
  if (!confirmed) return;
  touchDraft((draft) => {
    for (const level of LEVELS) {
      const map = draft.levelOverrides[level];
      if (!map) continue;
      for (const key of keys) delete map[key];
      if (Object.keys(map).length === 0) delete draft.levelOverrides[level];
    }
  });
  showToast(`已清除 ${keys.length} 个字段的导入值`, "info");
}

function clearAllImportedValues(): void {
  if (!selectedDraft.value) return;
  const keys = new Set<string>();
  for (const map of Object.values(selectedDraft.value.levelOverrides)) {
    for (const key of Object.keys(map)) keys.add(key);
  }
  void clearImportedValues([...keys]);
}

function applyCalibration(updates: Record<string, string>): void {
  const entries = Object.entries(updates);
  if (entries.length === 0) return;
  touchDraft((draft) => {
    for (const [key, value] of entries) draft.baseValues[key] = value;
  });
  showToast(`已应用校准建议：更新 ${entries.length} 个基准字段`, "success");
}

function setSelection(keys: string[], selected: boolean): void {
  const next = new Set(selectedKeys.value);
  for (const key of keys) {
    if (selected) next.add(key);
    else next.delete(key);
  }
  selectedKeys.value = [...next];
}

function setEnabled(enabled: boolean): void {
  touchDraft((draft) => {
    draft.enabled = enabled;
  });
}

function setTemplate(template: string): void {
  touchDraft((draft) => {
    draft.deviceIdTemplate = template;
  });
}

async function resetDraft(): Promise<void> {
  if (!selectedName.value || !selectedInfo.value) return;
  const initial = initialDrafts.value[selectedName.value];
  if (!initial) return;
  const confirmed = await askConfirm({
    title: "重置当前调音？",
    message: `将丢弃「${selectedInfo.value.displayName}」(${selectedName.value}) 的全部未保存修改，恢复为上次打开或保存时的状态。`,
    confirmText: "重置修改",
    tone: "danger",
  });
  if (!confirmed) return;
  drafts.value[selectedName.value] = cloneDraft(initial);
  selectedKeys.value = [];
  focusedKey.value = null;
  showToast("已重置当前调音的修改", "info");
}

function focusField(key: string): void {
  activeTab.value = "edit";
  if (focusTimer) window.clearTimeout(focusTimer);
  focusedKey.value = null;
  void nextTick(() => {
    if (mainScrollRef.value) mainScrollRef.value.scrollTop = 0;
    focusedKey.value = key;
    focusTimer = window.setTimeout(() => {
      if (focusedKey.value === key) focusedKey.value = null;
    }, 2200);
  });
}

function hasFiles(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes("Files");
}

function onDragEnter(event: DragEvent): void {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragCounter++;
  dragActive.value = true;
}

function onDragOver(event: DragEvent): void {
  if (!hasFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
}

function onDragLeave(event: DragEvent): void {
  if (!hasFiles(event)) return;
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) dragActive.value = false;
}

async function onDrop(event: DragEvent): Promise<void> {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragCounter = 0;
  dragActive.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  if (isDirty.value) {
    const confirmed = await askConfirm({
      title: "打开拖入的文件？",
      message: "当前文件有未保存的修改，打开拖入的文件将丢失这些修改。",
      confirmText: "继续打开",
      tone: "danger",
    });
    if (!confirmed) return;
  }
  try {
    const content = await file.text();
    loadText(content, file.name, "file", null);
  } catch (error) {
    showToast(`读取拖入文件失败：${errorText(error)}`, "error", 6000);
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === "s") {
    event.preventDefault();
    if (loaded.value) void handleSave(event.shiftKey);
  } else if (key === "o") {
    event.preventDefault();
    void handleOpen();
  }
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (!isDirty.value) return;
  event.preventDefault();
  event.returnValue = "";
}

onMounted(() => {
  window.addEventListener("dragenter", onDragEnter);
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("dragleave", onDragLeave);
  window.addEventListener("drop", onDrop);
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("beforeunload", onBeforeUnload);

  // Open straight into the editor with the bundled DAX example loaded.
  if (!loaded.value) loadText(sampleXml, "dax-default.xml", "sample", null, false);
});

onBeforeUnmount(() => {
  window.removeEventListener("dragenter", onDragEnter);
  window.removeEventListener("dragover", onDragOver);
  window.removeEventListener("dragleave", onDragLeave);
  window.removeEventListener("drop", onDrop);
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("beforeunload", onBeforeUnload);
  if (focusTimer) window.clearTimeout(focusTimer);
});
</script>

<template>
  <div class="app-root">
    <!-- Top bar -->
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark"><Icon name="logo" :size="20" :stroke-width="2" /></span>
        <div class="brand-text">
          <strong>DAX Studio</strong>
          <span>DOLBY TUNING EDITOR</span>
        </div>
      </div>

      <div v-if="loaded" class="file-chip" :title="fileChipTitle">
        <span class="file-chip-icon"><Icon name="file-text" :size="15" /></span>
        <span class="file-chip-name">{{ fileName }}</span>
        <span v-if="fileSource === 'sample'" class="file-tag">示例</span>
        <span class="file-state" :class="isDirty ? 'dirty' : 'clean'">
          <span class="state-dot"></span>
          {{ isDirty ? "未保存" : "无修改" }}
        </span>
      </div>
      <div v-else class="topbar-spacer"></div>

      <div class="topbar-actions">
        <template v-if="loaded">
          <button type="button" class="ghost-button" title="打开 DAX 文件 (Ctrl+O)" :disabled="busy" @click="handleOpen">
            <Icon name="folder" :size="15" />
            打开
          </button>
          <button
            type="button"
            class="ghost-button"
            title="另存为新的 XML 文件 (Ctrl+Shift+S)"
            :disabled="busy"
            @click="handleSave(true)"
          >
            <Icon name="save-as" :size="15" />
            另存为
          </button>
          <button
            type="button"
            class="primary-button"
            :disabled="!isDirty || busy"
            :title="isDirty ? '保存并写入生成的 1–15 级内容 (Ctrl+S)' : '当前没有需要保存的修改'"
            @click="handleSave(false)"
          >
            <Icon name="save" :size="15" />
            {{ busy ? "处理中…" : "保存" }}
          </button>
        </template>
        <template v-else>
          <span class="topbar-version">纯 Web · Vue 3 + Vite</span>
        </template>
      </div>
    </header>

    <!-- Workspace -->
    <div v-if="loaded && selectedInfo && selectedDraft && evaluation" class="app-body">
      <Sidebar
        :infos="infos"
        :selected-name="selectedName"
        :preview-level="previewLevel"
        :draft="selectedDraft"
        :dirty-names="dirtyNames"
        :level-error-counts="levelErrorCounts"
        :center-overridden="evaluation.centerOverriddenKeys.length > 0"
        :format-version="analysis?.formatVersion ?? '—'"
        :tool-version="analysis?.toolVersion ?? '—'"
        :tuning-count="analysis?.tuningCount ?? 0"
        :can-reset="canResetSelected"
        @select-tuning="selectTuning"
        @select-level="selectLevel"
        @update-enabled="setEnabled"
        @update-template="setTemplate"
        @reset-draft="resetDraft"
      />

      <main ref="mainScrollRef" class="workspace">
        <div class="workspace-head">
          <div class="bench-title">
            <div class="bench-line">
              <h1>{{ selectedInfo.displayName }}</h1>
              <code class="bench-code">{{ selectedInfo.name }}</code>
              <span class="bench-level">中心级 L{{ LEVEL_CENTER }}</span>
              <span v-if="selectedDraft.enabled" class="bench-series">系列生成已启用</span>
              <span v-else class="bench-series off">系列生成未启用</span>
            </div>
            <p class="bench-sub">
              编辑基准字段并设置变换规律，1–15 级实时计算；第 {{ LEVEL_CENTER }} 级为基准中心，数值步进字段自动与基准保持一致。
            </p>
          </div>

          <nav class="tabs" role="tablist" aria-label="工作区视图">
            <button
              v-for="tab in TABS"
              :key="tab.id"
              type="button"
              role="tab"
              class="tab-button"
              :class="{ active: activeTab === tab.id }"
              :aria-selected="activeTab === tab.id"
              @click="setTab(tab.id)"
            >
              <Icon :name="tab.icon" :size="15" />
              <span>{{ tab.label }}</span>
              <span v-if="tab.id === 'levels' && evaluation.activeRuleCount > 0" class="tab-badge">
                {{ evaluation.activeRuleCount }}
              </span>
              <span
                v-if="tab.id === 'xml' && selectedIssues.errors.length > 0"
                class="tab-alert"
                :title="`存在 ${selectedIssues.errors.length} 个错误`"
              ></span>
            </button>
          </nav>
        </div>

        <div class="workspace-body">
          <FieldEditor
            v-if="activeTab === 'edit'"
            :info="selectedInfo"
            :draft="selectedDraft"
            :evaluation="evaluation"
            :preview-level="previewLevel"
            :selected-keys="selectedKeys"
            :focused-key="focusedKey"
            @update-base="updateBase"
            @update-rule="updateRule"
            @set-selection="setSelection"
            @clear-imported="clearImportedValues"
          />

          <FrequencyChart
            v-if="activeTab === 'curve'"
            :info="selectedInfo"
            :evaluation="evaluation"
            :preview-level="previewLevel"
            @select-level="selectLevel"
          />

          <ChannelCalibration
            v-show="activeTab === 'calibrate'"
            :info="selectedInfo"
            :draft="selectedDraft"
            @apply="applyCalibration"
          />

          <TargetCalibration
            v-show="activeTab === 'target'"
            :info="selectedInfo"
            :draft="selectedDraft"
            @apply="applyCalibration"
          />

          <LevelPreview
            v-if="activeTab === 'levels'"
            :info="selectedInfo"
            :draft="selectedDraft"
            :evaluation="evaluation"
            :preview-level="previewLevel"
            @select-level="selectLevel"
          />

          <XmlPreview
            v-if="activeTab === 'xml' && generationResult"
            :xml="generationResult.xml"
            :errors="generationResult.errors"
            :warnings="generationResult.warnings"
            :stats="generationResult.stats"
            @save="handleSave(false)"
          />
        </div>
      </main>

      <RulePanel
        :info="selectedInfo"
        :draft="selectedDraft"
        :evaluation="evaluation"
        :selected-keys="selectedKeys"
        :issues="selectedIssues"
        @apply-batch="applyBatch"
        @clear-rules="clearRules"
        @remove-rule="removeRule"
        @focus-field="focusField"
        @clear-all-imported="clearAllImportedValues"
      />
    </div>

    <!-- Boot fallback while the bundled example loads -->
    <div v-else class="boot-screen">
      <span class="boot-logo"><Icon name="logo" :size="26" :stroke-width="2" /></span>
      <p>正在载入调音数据…</p>
      <button type="button" class="ghost-button" :disabled="busy" @click="handleOpen">
        <Icon name="folder" :size="15" />
        打开 DAX 文件
      </button>
    </div>

    <!-- Drag overlay -->
    <div v-if="dragActive" class="drop-overlay">
      <div class="drop-card">
        <span class="drop-icon"><Icon name="folder" :size="28" /></span>
        <strong>松开以打开 DAX 文件</strong>
        <span>支持 .xml / .dax 文件</span>
      </div>
    </div>

    <ConfirmDialog />
    <ToastHost />
  </div>
</template>

<style scoped>
.app-root {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-root);
  overflow: hidden;
}

/* Top bar */
.topbar {
  flex: none;
  height: 56px;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 16px;
  background: #0c0f17;
  border-bottom: 1px solid var(--border);
  position: relative;
  z-index: 30;
}

.brand {
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
}

.brand-mark {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #06151b;
  background: linear-gradient(140deg, #82e6f5 0%, #4fbfe0 55%, #8b9cff 100%);
  box-shadow:
    0 0 0 1px rgba(126, 227, 244, 0.35) inset,
    0 6px 18px rgba(73, 184, 217, 0.22);
}

.brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}

.brand-text strong {
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.015em;
  color: var(--text);
}

.brand-text span {
  font-family: var(--font-mono);
  font-size: 8px;
  letter-spacing: 0.13em;
  color: var(--text-faint);
  margin-top: 2px;
}

.file-chip {
  flex: 1;
  min-width: 0;
  max-width: 520px;
  height: 32px;
  display: flex;
  align-items: center;
  gap: 7px;
  margin-left: 6px;
  padding: 0 9px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.025);
  color: var(--text-secondary);
}

.file-chip-icon {
  flex: none;
  display: inline-flex;
  color: var(--accent);
  opacity: 0.9;
}

.file-chip-name {
  min-width: 0;
  font-size: 12px;
  font-weight: 550;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-tag {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(177, 140, 255, 0.12);
  border: 1px solid rgba(177, 140, 255, 0.22);
  color: var(--fn);
  font-size: 9.5px;
}

.file-state {
  flex: none;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  white-space: nowrap;
}

.file-state .state-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.file-state.clean {
  color: var(--success);
  background: var(--success-soft);
}

.file-state.dirty {
  color: var(--delta);
  background: var(--delta-soft);
}

.topbar-spacer {
  flex: 1;
}

.topbar-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 7px;
}

.topbar-version {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-faint);
  letter-spacing: 0.02em;
}

/* Workspace layout */
.app-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.workspace {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 16px 18px 0;
  background:
    radial-gradient(1100px 380px at 30% -140px, rgba(90, 209, 230, 0.055), transparent 65%),
    var(--bg-main);
}

.workspace-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}

.bench-title {
  min-width: 0;
}

.bench-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
}

.bench-line h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--text);
  line-height: 1.25;
}

.bench-code {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid var(--border);
}

.bench-level,
.bench-series {
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 550;
  white-space: nowrap;
}

.bench-level {
  color: var(--delta);
  background: var(--delta-soft);
  border: 1px solid rgba(245, 184, 92, 0.2);
}

.bench-series {
  color: var(--success);
  background: var(--success-soft);
  border: 1px solid rgba(110, 231, 168, 0.18);
}

.bench-series.off {
  color: var(--text-muted);
  background: rgba(255, 255, 255, 0.035);
  border-color: var(--border);
}

.bench-sub {
  margin: 4px 0 0;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--text-muted);
}

.tabs {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: rgba(0, 0, 0, 0.22);
}

.tab-button {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease;
}

.tab-button:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.tab-button.active {
  color: #eafaff;
  background: linear-gradient(180deg, rgba(90, 209, 230, 0.18), rgba(90, 209, 230, 0.09));
  border-color: rgba(90, 209, 230, 0.28);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.06) inset;
}

.tab-button.active :deep(svg) {
  color: var(--accent);
}

.tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: rgba(177, 140, 255, 0.16);
  color: var(--fn);
  font-family: var(--font-mono);
  font-size: 9px;
}

.tab-alert {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--danger);
  box-shadow: 0 0 8px rgba(255, 107, 129, 0.7);
}

.workspace-body {
  min-width: 0;
}

/* Drop overlay */
.drop-overlay {
  position: fixed;
  inset: 0;
  z-index: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(6, 10, 16, 0.78);
  backdrop-filter: blur(8px);
  pointer-events: none;
}

.drop-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 38px 58px;
  border-radius: 20px;
  border: 2px dashed rgba(90, 209, 230, 0.55);
  background: rgba(18, 26, 38, 0.92);
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5);
}

.drop-icon {
  width: 58px;
  height: 58px;
  border-radius: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(90, 209, 230, 0.12);
  color: var(--accent);
  margin-bottom: 4px;
}

.drop-card strong {
  font-size: 16px;
  color: var(--text);
}

.drop-card > span:last-child {
  font-size: 11.5px;
  color: var(--text-muted);
}

.boot-screen {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background:
    radial-gradient(900px 480px at 50% 25%, rgba(90, 209, 230, 0.07), transparent 65%),
    var(--bg-main);
  color: var(--text-muted);
  font-size: 12.5px;
}

.boot-screen p {
  margin: 0 0 4px;
}

.boot-logo {
  width: 50px;
  height: 50px;
  border-radius: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #06151b;
  background: linear-gradient(140deg, #82e6f5 0%, #4fbfe0 55%, #8b9cff 100%);
  box-shadow: 0 10px 26px rgba(73, 184, 217, 0.24);
}

@media (max-width: 1280px) {
  .workspace {
    padding: 14px 14px 0;
  }

  .workspace-head {
    flex-wrap: wrap;
    align-items: flex-start;
  }

  .tabs {
    align-self: flex-end;
  }

  .bench-sub {
    max-width: 520px;
  }
}

@media (max-width: 1120px) {
  .tabs .tab-button {
    padding: 0 8px;
  }
}
</style>
