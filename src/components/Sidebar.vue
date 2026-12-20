<script setup lang="ts">
import { computed } from "vue";
import type { TuningDraft, TuningInfo } from "../core/dax";
import {
  LEVELS,
  LEVEL_CENTER,
  LEVEL_END,
  LEVEL_START,
  renderDeviceId,
  validateDeviceTemplate,
} from "../core/dax";
import Icon from "./Icon.vue";

const props = defineProps<{
  infos: TuningInfo[];
  selectedName: string | null;
  previewLevel: number;
  draft: TuningDraft | null;
  dirtyNames: string[];
  levelErrorCounts: Record<number, number>;
  centerOverridden: boolean;
  formatVersion: string;
  toolVersion: string;
  tuningCount: number;
  canReset: boolean;
}>();

const emit = defineEmits<{
  (event: "select-tuning", name: string): void;
  (event: "select-level", level: number): void;
  (event: "update-enabled", enabled: boolean): void;
  (event: "update-template", template: string): void;
  (event: "reset-draft"): void;
}>();

const selectedInfo = computed(() => props.infos.find((info) => info.name === props.selectedName) ?? null);

const templateStatus = computed(() => {
  if (!selectedInfo.value || !props.draft) return null;
  return validateDeviceTemplate(props.draft.deviceIdTemplate, selectedInfo.value.name);
});

const templateExample = computed(() => {
  if (!selectedInfo.value || !props.draft) return "";
  return renderDeviceId(props.draft.deviceIdTemplate, selectedInfo.value.name, LEVEL_CENTER);
});

const importedValueCount = computed(() => {
  if (!props.draft) return 0;
  let count = 0;
  for (const values of Object.values(props.draft.levelOverrides)) {
    count += Object.keys(values).length;
  }
  return count;
});

function iconFor(info: TuningInfo): string {
  if (info.endpointType === "speaker") return "speaker";
  if (info.endpointType === "headphone") return "headphones";
  return "device";
}

function isDirty(name: string): boolean {
  return props.dirtyNames.includes(name);
}

function levelTitle(level: number): string {
  const name = selectedInfo.value ? `${selectedInfo.value.name}_${level}` : `L${level}`;
  if (level === LEVEL_CENTER) return `L${level} · 中心级，与 ${selectedInfo.value?.name ?? "基准"} 同步`;
  return `预览 L${level} · ${name}`;
}
</script>

<template>
  <aside class="sidebar">
    <div class="sidebar-scroll">
      <!-- Tuning list -->
      <section class="side-section">
        <div class="section-caption">
          <span>调音配置</span>
          <span class="caption-count">{{ infos.length }}</span>
        </div>
        <div class="tuning-list">
          <button
            v-for="info in infos"
            :key="info.name"
            type="button"
            class="tuning-item"
            :class="{ active: info.name === selectedName }"
            @click="emit('select-tuning', info.name)"
          >
            <span class="tuning-icon"><Icon :name="iconFor(info)" :size="17" /></span>
            <span class="tuning-text">
              <span class="tuning-title-row">
                <span class="tuning-title">{{ info.displayName }}</span>
                <span v-if="isDirty(info.name)" class="dirty-dot" title="有未保存的修改"></span>
              </span>
              <span class="tuning-code">{{ info.name }}</span>
            </span>
            <span class="tuning-badge" :class="{ series: info.variantLevels.length > 0 }">
              {{ info.variantLevels.length > 0 ? `${info.variantLevels.length} 级` : info.endpointTypeLabel }}
            </span>
          </button>
        </div>
      </section>

      <template v-if="selectedInfo && draft">
        <!-- Selected tuning meta -->
        <section class="side-section">
          <div class="meta-card">
            <div class="meta-head">
              <span class="meta-title">{{ selectedInfo.displayName }}</span>
              <span class="meta-pill accent">{{ selectedInfo.orientationLabel }}</span>
            </div>
            <code class="meta-code">{{ selectedInfo.name }}</code>
            <div class="meta-grid">
              <div class="meta-cell">
                <span>采样率</span>
                <strong>{{ selectedInfo.tunedRate }}</strong>
              </div>
              <div class="meta-cell">
                <span>输出声道</span>
                <strong>{{ selectedInfo.outputChannels }}</strong>
              </div>
              <div class="meta-cell">
                <span>端点类型</span>
                <strong>{{ selectedInfo.endpointType }}</strong>
              </div>
              <div class="meta-cell">
                <span>字段数量</span>
                <strong>{{ selectedInfo.fields.length }}</strong>
              </div>
            </div>
          </div>
        </section>

        <!-- Level preview selector -->
        <section class="side-section">
          <div class="section-caption">
            <span>级别预览</span>
            <span class="caption-note">1–15 · 中心 L{{ LEVEL_CENTER }}</span>
          </div>
          <div class="level-grid">
            <button
              v-for="level in LEVELS"
              :key="level"
              type="button"
              class="level-cell"
              :class="{
                active: previewLevel === level,
                center: level === LEVEL_CENTER,
                'has-error': (levelErrorCounts[level] ?? 0) > 0,
              }"
              :title="levelTitle(level)"
              @click="emit('select-level', level)"
            >
              <span class="level-number">{{ level }}</span>
              <span v-if="level === LEVEL_CENTER" class="level-center-mark">中心</span>
              <span v-else-if="level === previewLevel" class="level-selected-mark"></span>
              <span v-if="(levelErrorCounts[level] ?? 0) > 0" class="level-error-dot"></span>
            </button>
          </div>
          <p class="side-hint">
            <template v-if="previewLevel === LEVEL_CENTER">
              当前为中心级 <strong>L{{ LEVEL_CENTER }}</strong>，数值步进字段与基准完全一致。
              <span v-if="centerOverridden" class="hint-warning">有函数规则覆盖了中心级。</span>
            </template>
            <template v-else>
              正在预览 <strong>L{{ previewLevel }}</strong>：偏移 <code>{{ previewLevel - LEVEL_CENTER > 0 ? "+" : "" }}{{ previewLevel - LEVEL_CENTER }}</code> 级。
            </template>
          </p>
        </section>

        <!-- Series generation -->
        <section class="side-section">
          <div class="section-caption">
            <span>系列生成</span>
            <span v-if="draft.enabled" class="caption-badge">已启用</span>
            <span v-else class="caption-note">未启用</span>
          </div>
          <div class="series-card" :class="{ enabled: draft.enabled }">
            <div class="series-row">
              <div class="series-text">
                <strong>生成 {{ LEVEL_START }}–{{ LEVEL_END }} 级系列</strong>
                <span>重写 <code>{{ selectedInfo.name }}_{{ LEVEL_START }}</code> … <code>_{{ LEVEL_END }}</code></span>
              </div>
              <button
                type="button"
                class="switch"
                :class="{ on: draft.enabled }"
                role="switch"
                :aria-checked="draft.enabled"
                aria-label="启用系列生成"
                @click="emit('update-enabled', !draft.enabled)"
              >
                <span class="switch-thumb"></span>
              </button>
            </div>

            <div v-if="!draft.enabled" class="series-off-note">
              <template v-if="selectedInfo.variantLevels.length > 0">
                保存时仅写入基准调音，原有 1–15 级内容保持不变（不会随基准改动同步）。
              </template>
              <template v-else>
                开启后保存时会在基准调音后自动写入 15 个派生级别。
              </template>
            </div>

            <template v-else>
              <label class="template-field">
                <span class="template-label">
                  设备 ID 模板
                  <span class="template-valid" :class="{ invalid: templateStatus && !templateStatus.ok }">
                    {{ templateStatus?.ok ? "有效" : "需包含 {level}" }}
                  </span>
                </span>
                <input
                  class="text-input mono"
                  type="text"
                  :value="draft.deviceIdTemplate"
                  placeholder="speaker_{level}"
                  spellcheck="false"
                  autocomplete="off"
                  @input="emit('update-template', ($event.target as HTMLInputElement).value)"
                />
              </label>
              <p v-if="templateStatus && !templateStatus.ok" class="template-error">
                <Icon name="alert" :size="12" />
                {{ templateStatus.error }}
              </p>
              <p v-else class="template-hint">
                L{{ LEVEL_CENTER }} → <code>{{ templateExample }}</code>，端口
                <code>{{ selectedInfo.deviceEndpointPort }}</code>
              </p>
              <p class="template-placeholders">
                占位符：<code>{level}</code> <code>{base}</code> <code>{prefix}</code> <code>{name}</code>
              </p>
              <p v-if="importedValueCount > 0" class="imported-note">
                <Icon name="check" :size="12" />
                已从文件导入 {{ importedValueCount }} 个 L1–L15 字段值，未设规则的字段保存时保留原值
              </p>
            </template>
          </div>
        </section>

        <section class="side-section">
          <button
            type="button"
            class="ghost-button full"
            :disabled="!canReset"
            @click="emit('reset-draft')"
          >
            <Icon name="reset" :size="15" />
            重置当前调音的修改
          </button>
        </section>
      </template>
    </div>

    <footer class="sidebar-footer">
      <div class="footer-row">
        <span>格式版本</span>
        <code>{{ formatVersion }}</code>
      </div>
      <div class="footer-row">
        <span>工具版本</span>
        <code>{{ toolVersion }}</code>
      </div>
      <div class="footer-row">
        <span>文件内调音数</span>
        <code>{{ tuningCount }}</code>
      </div>
    </footer>
  </aside>
</template>

<style scoped>
.sidebar {
  width: 252px;
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border);
}

.sidebar-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.side-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section-caption {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 4px;
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.caption-count,
.caption-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 17px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--bg-raised);
  color: var(--text-secondary);
  font-size: 10px;
  letter-spacing: 0;
}

.caption-badge {
  background: var(--success-soft);
  color: var(--success);
}

.caption-note {
  margin-left: auto;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
  color: var(--text-faint);
}

/* Tuning list */
.tuning-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tuning-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  cursor: pointer;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.tuning-item:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.tuning-item.active {
  background: linear-gradient(135deg, rgba(90, 209, 230, 0.12), rgba(108, 140, 255, 0.08));
  border-color: rgba(90, 209, 230, 0.24);
  color: var(--text);
}

.tuning-icon {
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-raised);
  border: 1px solid var(--border);
  color: var(--text-muted);
}

.tuning-item.active .tuning-icon {
  color: var(--accent);
  border-color: rgba(90, 209, 230, 0.24);
  background: rgba(90, 209, 230, 0.08);
}

.tuning-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.tuning-title-row {
  display: flex;
  align-items: center;
  gap: 5px;
}

.tuning-title {
  font-size: 12px;
  font-weight: 600;
  color: inherit;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tuning-code {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dirty-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--delta);
  box-shadow: 0 0 0 2px rgba(245, 184, 92, 0.16);
  flex: none;
}

.tuning-badge {
  flex: none;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--bg-raised);
  color: var(--text-muted);
  border: 1px solid var(--border);
}

.tuning-badge.series {
  color: var(--accent);
  border-color: rgba(90, 209, 230, 0.2);
  background: rgba(90, 209, 230, 0.06);
}

/* Meta card */
.meta-card {
  padding: 9px 10px 8px;
  border-radius: 11px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.meta-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.meta-title {
  font-size: 13px;
  font-weight: 650;
  color: var(--text);
}

.meta-pill {
  font-size: 10px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-raised);
  color: var(--text-muted);
}

.meta-pill.accent {
  color: var(--accent);
  background: rgba(90, 209, 230, 0.09);
}

.meta-code {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-faint);
}

.meta-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
  margin-top: 4px;
}

.meta-cell {
  display: flex;
  flex-direction: column;
  gap: 0;
  padding: 4px 6px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid rgba(255, 255, 255, 0.035);
}

.meta-cell span {
  font-size: 9.5px;
  color: var(--text-faint);
}

.meta-cell strong {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  color: var(--text-secondary);
}

/* Level grid */
.level-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
}

.level-cell {
  position: relative;
  height: 36px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
  color: var(--text-secondary);
  cursor: pointer;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease,
    transform 0.1s ease;
}

.level-cell:hover {
  border-color: var(--border-strong);
  background: var(--bg-hover);
  color: var(--text);
}

.level-cell:active {
  transform: translateY(1px);
}

.level-number {
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.1;
}

.level-cell.center {
  border-color: rgba(245, 184, 92, 0.4);
  background: rgba(245, 184, 92, 0.06);
  color: var(--delta);
}

.level-center-mark {
  font-size: 8.5px;
  line-height: 1.2;
  letter-spacing: 0.06em;
  color: var(--delta);
  opacity: 0.9;
}

.level-cell.active {
  border-color: var(--accent);
  background: linear-gradient(160deg, rgba(90, 209, 230, 0.22), rgba(108, 140, 255, 0.14));
  color: #fff;
  box-shadow: 0 0 0 2px rgba(90, 209, 230, 0.14);
}

.level-cell.center.active {
  border-color: var(--delta);
  background: linear-gradient(160deg, rgba(245, 184, 92, 0.26), rgba(245, 184, 92, 0.1));
  color: #fff;
  box-shadow: 0 0 0 2px rgba(245, 184, 92, 0.15);
}

.level-cell.center.active .level-center-mark {
  color: #ffe0b0;
}

.level-selected-mark {
  width: 12px;
  height: 2px;
  border-radius: 2px;
  background: currentColor;
  opacity: 0.65;
  position: absolute;
  bottom: 4px;
}

.level-error-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--danger);
}

.side-hint {
  margin: 0 2px;
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--text-muted);
}

.side-hint strong {
  color: var(--text);
  font-weight: 600;
}

.side-hint code,
.template-placeholders code,
.template-hint code,
.series-text code {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-secondary);
  background: rgba(255, 255, 255, 0.045);
  padding: 1px 4px;
  border-radius: 4px;
}

.hint-warning {
  color: var(--delta);
}

/* Series card */
.series-card {
  padding: 9px 10px;
  border-radius: 11px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.series-card.enabled {
  border-color: rgba(90, 209, 230, 0.2);
}

.series-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.series-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.series-text strong {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
}

.series-text span {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--text-faint);
}

.switch {
  flex: none;
  width: 36px;
  height: 20px;
  padding: 2px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--bg-raised);
  cursor: pointer;
  transition:
    background 0.18s ease,
    border-color 0.18s ease;
}

.switch-thumb {
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--text-muted);
  transition:
    transform 0.18s ease,
    background 0.18s ease;
}

.switch.on {
  background: rgba(90, 209, 230, 0.22);
  border-color: rgba(90, 209, 230, 0.55);
}

.switch.on .switch-thumb {
  transform: translateX(16px);
  background: var(--accent);
  box-shadow: 0 0 8px rgba(90, 209, 230, 0.55);
}

.series-off-note {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--text-muted);
  padding-top: 7px;
  border-top: 1px dashed var(--border);
}

.template-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.template-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--text-muted);
}

.template-valid {
  color: var(--success);
  font-size: 10px;
}

.template-valid.invalid {
  color: var(--danger);
}

.template-error {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 0;
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--danger);
}

.template-hint,
.template-placeholders {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.55;
  color: var(--text-muted);
}

.template-placeholders {
  color: var(--text-faint);
}

.imported-note {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 0;
  padding-top: 7px;
  border-top: 1px dashed var(--border);
  font-size: 10px;
  line-height: 1.5;
  color: var(--success);
}

.imported-note svg {
  flex: none;
  margin-top: 2px;
}

/* Footer */
.sidebar-footer {
  flex: none;
  padding: 8px 14px 9px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: rgba(0, 0, 0, 0.1);
}

.footer-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--text-faint);
}

.footer-row code {
  font-family: var(--font-mono);
  color: var(--text-muted);
}
</style>
