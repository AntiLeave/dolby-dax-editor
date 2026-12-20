<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import sampleXml from "./assets/dax-default.xml?raw";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import FieldEditor from "./components/FieldEditor.vue";
import Icon from "./components/Icon.vue";
import LevelPreview from "./components/LevelPreview.vue";
import RulePanel from "./components/RulePanel.vue";
import Sidebar from "./components/Sidebar.vue";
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
import { cloneDraft, cloneDrafts, stableDraftsSnapshot } from "./core/snapshot";
import type { DocumentAnalysis, TuningDraft } from "./core/dax";
import { parseXml, type XmlDocument } from "./core/xml";
import { openXmlFile, saveXmlFile, supportsFileSystemAccess } from "./services/file";

type TabId = "edit" | "levels" | "xml";

const TABS: { id: TabId; label: string; icon: string }[] = [
  { id: "edit", label: "基准编辑", icon: "sliders" },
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
): void {
  try {
    const doc = parseXml(text);
    const parsed = analyzeDocument(doc, text);
    if (parsed.infos.length === 0) {
      throw new Error("未找到可编辑的 <tuning> 调音节点");
    }

    const initial: Record<string, TuningDraft> = {};
    for (const info of parsed.infos) initial[info.name] = createInitialDraft(info);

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

    showToast(
      `已载入 ${name} · ${parsed.infos.length} 个基准调音 / 共 ${parsed.tuningCount} 个调音`,
      "success",
    );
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

async function loadSample(): Promise<void> {
  if (busy.value) return;
  if (isDirty.value) {
    const confirmed = await askConfirm({
      title: "载入示例文件？",
      message: "当前文件有未保存的修改，载入示例文件将丢失这些修改。",
      confirmText: "载入示例",
      tone: "danger",
    });
    if (!confirmed) return;
  }
  loadText(sampleXml, "dax-default.xml", "sample", null);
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

    if (result.warnings.length > 0) {
      showToast(`已保存 ${saved.name}，另有 ${result.warnings.length} 条提示可在 XML 输出中查看`, "success", 4200);
    } else {
      showToast(`已保存 ${saved.name}`, "success");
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

  const params = new URLSearchParams(window.location.search);
  if (params.has("sample")) void loadSample();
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
          />

          <LevelPreview
            v-else-if="activeTab === 'levels'"
            :info="selectedInfo"
            :draft="selectedDraft"
            :evaluation="evaluation"
            :preview-level="previewLevel"
            @select-level="selectLevel"
          />

          <XmlPreview
            v-else-if="activeTab === 'xml' && generationResult"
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
      />
    </div>

    <!-- Landing screen -->
    <div v-else class="landing">
      <div class="landing-inner">
        <div class="hero-copy">
          <div class="hero-badge">
            <span class="pulse-dot"></span>
            DOLBY AUDIO TUNING WORKBENCH
          </div>
          <h1>
            批量编辑 DAX 调音
            <br />
            <span class="hero-gradient">一次定义，生成 15 级。</span>
          </h1>
          <p class="hero-lead">
            以 <code>speaker_landscape</code> 为基准（中心 L7），同时编辑字段与变换规律：填写数字表示每一级的变化量，填写函数则对每一级直接求值，自动生成
            <code>_1</code> 到 <code>_15</code> 的完整配置。
          </p>

          <div class="hero-actions">
            <button type="button" class="primary-button hero-button" :disabled="busy" @click="handleOpen">
              <Icon name="folder" :size="17" />
              打开 DAX 文件
            </button>
            <button type="button" class="ghost-button hero-button" :disabled="busy" @click="loadSample">
              <Icon name="file-text" :size="16" />
              载入示例 dax-default.xml
            </button>
          </div>
          <p class="drop-hint">
            <Icon name="arrow-down" :size="13" />
            也可以将 <code>.xml</code> / <code>.dax</code> 文件直接拖放到窗口中 · 按
            <kbd>Ctrl</kbd> + <kbd>O</kbd> 打开
          </p>

          <div class="feature-grid">
            <div class="feature">
              <span class="feature-icon delta"><Icon name="sliders" :size="17" /></span>
              <div>
                <strong>基准 + 规则</strong>
                <p>直接编辑基准字段，数字作步进 Δ，函数直接作用于每一级，支持批量应用。</p>
              </div>
            </div>
            <div class="feature">
              <span class="feature-icon accent"><Icon name="layers" :size="17" /></span>
              <div>
                <strong>1–15 级自动生成</strong>
                <p>中心 L7 默认与基准同步，自动重写系列调音与设备 ID。</p>
              </div>
            </div>
            <div class="feature">
              <span class="feature-icon fn"><Icon name="code" :size="17" /></span>
              <div>
                <strong>无损 XML 输出</strong>
                <p>保留未编辑的节点与格式，保存前实时校验并预览完整 XML。</p>
              </div>
            </div>
          </div>
        </div>

        <div class="hero-visual" aria-hidden="true">
          <div class="visual-card">
            <div class="visual-head">
              <span class="visual-dots"><i></i><i></i><i></i></span>
              <code>speaker_landscape → _1 … _15</code>
              <span class="visual-pill">实时预览</span>
            </div>

            <div class="visual-formulas">
              <div class="vf-row">
                <span class="vf-badge delta">Δ</span>
                <code>-5</code>
                <span class="vf-name">47 Hz · gain_left</span>
                <span class="vf-seq">90 → 60 → 20</span>
              </div>
              <div class="vf-row">
                <span class="vf-badge fn">ƒ</span>
                <code>clamp(base-(level-7)*8, 0, 96)</code>
                <span class="vf-seq">逐级求值</span>
              </div>
            </div>

            <div class="visual-matrix">
              <div class="vm-row vm-head">
                <span>级别 / 字段</span>
                <span>L1</span>
                <span class="center">L7</span>
                <span>L10</span>
                <span class="hot">L15</span>
              </div>
              <div class="vm-row">
                <span>gain_left · 47 Hz</span>
                <span>90</span>
                <span class="center">60</span>
                <span>45</span>
                <span class="hot">20</span>
              </div>
              <div class="vm-row">
                <span>harmgains[0]</span>
                <span>68</span>
                <span class="center">32</span>
                <span>14</span>
                <span class="hot">0</span>
              </div>
              <div class="vm-row">
                <span>regulator-enable</span>
                <span>true</span>
                <span class="center">false</span>
                <span>false</span>
                <span class="hot">false</span>
              </div>
            </div>

            <div class="visual-levels">
              <span
                v-for="level in LEVELS"
                :key="level"
                :class="{ center: level === LEVEL_CENTER, edge: level === 1 || level === 15 }"
              >
                {{ level }}
              </span>
            </div>

            <div class="visual-foot">
              <span class="vf-foot-left"><Icon name="shield" :size="13" /> 本地处理 · 无损保留其余 XML</span>
              <span class="vf-foot-right">L7 = 基准</span>
            </div>
          </div>
          <div class="hero-glow glow-one"></div>
          <div class="hero-glow glow-two"></div>
        </div>
      </div>

      <footer class="landing-footer">
        <span><Icon name="keyboard" :size="13" /> Ctrl+O 打开 · Ctrl+S 保存 · Ctrl+Shift+S 另存为</span>
        <span>Dolby DAX Editor · 支持 format_version 3.x 调音文件</span>
      </footer>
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

/* Landing */
.landing {
  flex: 1;
  min-height: 0;
  position: relative;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  background:
    radial-gradient(900px 500px at 12% 15%, rgba(90, 209, 230, 0.08), transparent 62%),
    radial-gradient(800px 520px at 90% 90%, rgba(108, 140, 255, 0.09), transparent 62%),
    linear-gradient(180deg, #0a0e16 0%, #090c12 100%);
}

.landing::before {
  content: "";
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(255, 255, 255, 0.024) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.024) 1px, transparent 1px);
  background-size: 46px 46px;
  mask-image: radial-gradient(ellipse 80% 70% at 50% 35%, #000 15%, transparent 78%);
  pointer-events: none;
}

.landing-inner {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 1240px;
  margin: auto;
  padding: 40px 44px 30px;
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
  align-items: center;
  gap: 46px;
}

.hero-copy {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.hero-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(90, 209, 230, 0.22);
  background: rgba(90, 209, 230, 0.07);
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.12em;
}

.pulse-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 3px rgba(90, 209, 230, 0.16);
}

.hero-copy h1 {
  margin: 18px 0 14px;
  font-size: clamp(34px, 3.6vw, 48px);
  line-height: 1.18;
  font-weight: 750;
  letter-spacing: -0.025em;
  color: #f4f7fc;
}

.hero-gradient {
  background: linear-gradient(100deg, #8be8f6 0%, #7fb7ff 48%, #c0a2ff 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.hero-lead {
  max-width: 560px;
  margin: 0 0 24px;
  font-size: 13.5px;
  line-height: 1.85;
  color: var(--text-muted);
}

.hero-lead code {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-secondary);
  background: rgba(255, 255, 255, 0.055);
  border: 1px solid rgba(255, 255, 255, 0.06);
  padding: 1px 5px;
  border-radius: 5px;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.hero-button {
  height: 42px;
  padding: 0 18px;
  font-size: 13px;
  border-radius: 11px;
}

.hero-actions .primary-button.hero-button {
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.28) inset,
    0 10px 28px rgba(65, 184, 211, 0.28);
}

.hero-actions .ghost-button.hero-button {
  background: rgba(255, 255, 255, 0.035);
  border-color: var(--border-strong);
  color: var(--text-secondary);
}

.hero-actions .ghost-button.hero-button:hover {
  background: rgba(255, 255, 255, 0.07);
  color: var(--text);
}

.drop-hint {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin: 12px 0 0;
  font-size: 11px;
  color: var(--text-faint);
}

.drop-hint code,
.landing kbd {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-muted);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border);
  padding: 1px 5px;
  border-radius: 4px;
}

.feature-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  width: 100%;
  margin-top: 32px;
}

.feature {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 11px 11px 12px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: rgba(18, 23, 34, 0.62);
  backdrop-filter: blur(6px);
}

.feature-icon {
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.feature-icon.delta {
  color: var(--delta);
  background: var(--delta-soft);
}
.feature-icon.accent {
  color: var(--accent);
  background: rgba(90, 209, 230, 0.1);
}
.feature-icon.fn {
  color: var(--fn);
  background: var(--fn-soft);
}

.feature strong {
  display: block;
  font-size: 12px;
  font-weight: 650;
  color: var(--text);
  margin-bottom: 3px;
}

.feature p {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.65;
  color: var(--text-muted);
}

/* Hero visual */
.hero-visual {
  position: relative;
  min-width: 0;
}

.visual-card {
  position: relative;
  z-index: 2;
  border-radius: 18px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: linear-gradient(165deg, rgba(22, 28, 42, 0.94), rgba(12, 16, 25, 0.96));
  box-shadow:
    0 40px 80px rgba(0, 0, 0, 0.45),
    0 1px 0 rgba(255, 255, 255, 0.08) inset;
  overflow: hidden;
  transform: perspective(1400px) rotateY(-4deg) rotateX(1.5deg);
}

.visual-head {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 14px;
  border-bottom: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.022);
}

.visual-dots {
  display: inline-flex;
  gap: 5px;
}

.visual-dots i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #2c3547;
}
.visual-dots i:first-child {
  background: rgba(255, 107, 129, 0.7);
}
.visual-dots i:nth-child(2) {
  background: rgba(245, 184, 92, 0.7);
}
.visual-dots i:nth-child(3) {
  background: rgba(110, 231, 168, 0.65);
}

.visual-head code {
  flex: 1;
  min-width: 0;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.visual-pill {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(90, 209, 230, 0.1);
  color: var(--accent);
  font-size: 9.5px;
  border: 1px solid rgba(90, 209, 230, 0.22);
}

.visual-formulas {
  padding: 13px 14px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.vf-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  padding: 7px 9px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: rgba(0, 0, 0, 0.18);
}

.vf-badge {
  flex: none;
  width: 19px;
  height: 19px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
}

.vf-badge.delta {
  color: var(--delta);
  background: var(--delta-soft);
}
.vf-badge.fn {
  color: var(--fn);
  background: var(--fn-soft);
}

.vf-row code {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.vf-name {
  font-size: 10px;
  color: var(--text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.vf-seq {
  margin-left: auto;
  flex: none;
  font-family: var(--font-mono);
  font-size: 9.5px;
  color: var(--success);
  white-space: nowrap;
}

.visual-matrix {
  margin: 2px 14px 12px;
  border-radius: 10px;
  border: 1px solid var(--border);
  overflow: hidden;
}

.vm-row {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) repeat(4, minmax(38px, 0.62fr));
  align-items: center;
  border-bottom: 1px solid rgba(255, 255, 255, 0.045);
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-muted);
}

.vm-row:last-child {
  border-bottom: 0;
}

.vm-row > span {
  padding: 7px 6px;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.vm-row > span:first-child {
  text-align: left;
  padding-left: 10px;
  font-family: var(--font-sans);
  font-size: 10.5px;
  color: var(--text-secondary);
}

.vm-head {
  background: rgba(255, 255, 255, 0.03);
  color: var(--text-faint);
  font-size: 9.5px;
}

.vm-head > span:first-child {
  color: var(--text-faint) !important;
  font-size: 9.5px !important;
}

.vm-row .center {
  color: var(--delta);
  background: rgba(245, 184, 92, 0.055);
  font-weight: 600;
}

.vm-row .hot {
  color: var(--success);
  font-weight: 600;
}

.visual-levels {
  display: grid;
  grid-template-columns: repeat(15, 1fr);
  gap: 3px;
  padding: 0 14px 13px;
}

.visual-levels span {
  height: 23px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.035);
  border: 1px solid rgba(255, 255, 255, 0.045);
  font-family: var(--font-mono);
  font-size: 8.5px;
  color: var(--text-faint);
}

.visual-levels span.center {
  background: rgba(245, 184, 92, 0.16);
  border-color: rgba(245, 184, 92, 0.45);
  color: var(--delta);
  font-weight: 700;
}

.visual-levels span.edge {
  background: rgba(90, 209, 230, 0.1);
  border-color: rgba(90, 209, 230, 0.22);
  color: var(--accent);
}

.visual-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--border);
  background: rgba(0, 0, 0, 0.14);
  font-size: 10px;
  color: var(--text-faint);
}

.vf-foot-left {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-muted);
}

.vf-foot-right {
  font-family: var(--font-mono);
  color: var(--delta);
  white-space: nowrap;
}

.hero-glow {
  position: absolute;
  border-radius: 50%;
  filter: blur(70px);
  pointer-events: none;
  z-index: 1;
}

.glow-one {
  width: 260px;
  height: 260px;
  right: -50px;
  top: -60px;
  background: rgba(90, 209, 230, 0.2);
}

.glow-two {
  width: 240px;
  height: 240px;
  left: -60px;
  bottom: -80px;
  background: rgba(139, 140, 255, 0.18);
}

.landing-footer {
  position: relative;
  z-index: 1;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 14px 44px 18px;
  font-size: 10.5px;
  color: var(--text-faint);
}

.landing-footer span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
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

@media (max-width: 1280px) {
  .workspace {
    padding: 14px 14px 0;
  }

  .bench-sub {
    max-width: 520px;
  }

  .hero-copy h1 {
    font-size: 36px;
  }

  .landing-inner {
    gap: 30px;
    padding: 30px 32px 24px;
  }
}

@media (max-width: 1120px) {
  .landing-inner {
    grid-template-columns: 1fr;
    padding-top: 26px;
  }

  .hero-visual {
    display: none;
  }

  .feature-grid {
    margin-top: 22px;
  }

  .tabs .tab-button {
    padding: 0 8px;
  }
}
</style>
