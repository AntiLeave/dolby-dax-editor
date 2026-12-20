<script setup lang="ts">
import { computed } from "vue";
import type { GenerationStats, ValidationIssue } from "../core/dax";
import { showToast } from "../composables/toast";
import Icon from "./Icon.vue";

const props = defineProps<{
  xml: string;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  stats: GenerationStats;
}>();

const emit = defineEmits<{
  (event: "save"): void;
}>();

const lines = computed(() => props.xml.split(/\r?\n/));
const byteSize = computed(() => new Blob([props.xml]).size);

const formattedSize = computed(() => {
  const bytes = byteSize.value;
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
});

async function copyXml(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.xml);
    showToast("已复制完整 XML 到剪贴板", "success");
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = props.xml;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand("copy");
      showToast("已复制完整 XML 到剪贴板", "success");
    } catch {
      showToast("复制失败，请手动选择文本复制", "error");
    }
    textarea.remove();
  }
}
</script>

<template>
  <div class="xml-preview">
    <div class="xml-toolbar">
      <div class="xml-stats">
        <div class="xml-stat">
          <span>生成系列</span>
          <strong>{{ stats.generatedSeries }}</strong>
        </div>
        <div class="xml-stat">
          <span>调音总数</span>
          <strong>{{ stats.tuningCount }}</strong>
        </div>
        <div class="xml-stat">
          <span>生效规则</span>
          <strong>{{ stats.activeRuleCount }}</strong>
        </div>
        <div class="xml-stat">
          <span>文件大小</span>
          <strong>{{ formattedSize }}</strong>
        </div>
        <div class="xml-stat">
          <span>行数</span>
          <strong>{{ lines.length }}</strong>
        </div>
      </div>
      <div class="xml-actions">
        <button type="button" class="ghost-button" @click="copyXml">
          <Icon name="copy" :size="14" />
          复制 XML
        </button>
        <button type="button" class="primary-button" @click="emit('save')">
          <Icon name="save" :size="14" />
          保存文件
        </button>
      </div>
    </div>

    <div v-if="errors.length" class="xml-banner error">
      <span class="banner-icon"><Icon name="alert" :size="16" /></span>
      <div class="banner-body">
        <strong>发现 {{ errors.length }} 个错误，保存已被阻止</strong>
        <ul>
          <li v-for="issue in errors.slice(0, 4)" :key="`${issue.tuning}-${issue.fieldKey ?? issue.message}`">
            <template v-if="issue.tuning">[{{ issue.tuning }}] </template>
            <template v-if="issue.fieldLabel">{{ issue.fieldLabel }} · </template>
            {{ issue.message }}
          </li>
          <li v-if="errors.length > 4">…还有 {{ errors.length - 4 }} 个错误</li>
        </ul>
      </div>
    </div>

    <div v-if="warnings.length" class="xml-banner warning">
      <span class="banner-icon"><Icon name="info" :size="16" /></span>
      <div class="banner-body">
        <strong>{{ warnings.length }} 条提示</strong>
        <ul>
          <li v-for="issue in warnings.slice(0, 6)" :key="`${issue.tuning}-${issue.fieldKey ?? issue.message}`">
            <template v-if="issue.tuning">[{{ issue.tuning }}] </template>
            <template v-if="issue.fieldLabel">{{ issue.fieldLabel }} · </template>
            {{ issue.message }}
          </li>
          <li v-if="warnings.length > 6">…还有 {{ warnings.length - 6 }} 条提示（可在「基准编辑」中查看字段琥珀色标记）</li>
        </ul>
      </div>
    </div>

    <div class="code-card">
      <div class="code-card-head">
        <span class="code-dots"><i></i><i></i><i></i></span>
        <span class="code-title">dax-output.xml</span>
        <span class="code-note">保存时将写入的完整文件内容（UTF-8）· 规则以注释形式嵌入</span>
      </div>
      <div class="code-scroll" tabindex="0">
        <div v-for="(line, index) in lines" :key="index" class="code-line">
          <span class="line-no">{{ index + 1 }}</span>
          <span class="line-text">{{ line || " " }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.xml-preview {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 24px;
}

.xml-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.xml-stats {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.xml-stat {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
}

.xml-stat span {
  font-size: 10.5px;
  color: var(--text-faint);
}

.xml-stat strong {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text);
}

.xml-actions {
  display: flex;
  align-items: center;
  gap: 7px;
}

.xml-banner {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid transparent;
  font-size: 11.5px;
  line-height: 1.6;
}

.xml-banner.error {
  border-color: rgba(255, 107, 129, 0.3);
  background: rgba(255, 107, 129, 0.07);
  color: #ffadb9;
}

.xml-banner.warning {
  border-color: rgba(245, 184, 92, 0.26);
  background: rgba(245, 184, 92, 0.06);
  color: #f2cf99;
}

.banner-icon {
  flex: none;
  margin-top: 2px;
}

.banner-body {
  min-width: 0;
}

.banner-body strong {
  display: block;
  font-weight: 650;
  color: inherit;
}

.banner-body ul {
  margin: 3px 0 0;
  padding-left: 16px;
}

.banner-body li {
  word-break: break-word;
}

.code-card {
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  background: #0a0d14;
  overflow: hidden;
}

.code-card-head {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 38px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.025);
}

.code-dots {
  display: inline-flex;
  gap: 5px;
}

.code-dots i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #2c3547;
}

.code-dots i:first-child {
  background: #d96470;
  opacity: 0.75;
}
.code-dots i:nth-child(2) {
  background: #e2b35e;
  opacity: 0.75;
}
.code-dots i:nth-child(3) {
  background: #5bbf8c;
  opacity: 0.75;
}

.code-title {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-secondary);
}

.code-note {
  margin-left: auto;
  font-size: 10.5px;
  color: var(--text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.code-scroll {
  max-height: calc(100vh - 320px);
  min-height: 340px;
  overflow: auto;
  padding: 10px 0 12px;
  outline: none;
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.65;
  color: #b9c4d8;
  tab-size: 2;
}

.code-line {
  display: flex;
  align-items: flex-start;
  width: max-content;
  min-width: 100%;
  padding-right: 18px;
}

.code-line:hover {
  background: rgba(255, 255, 255, 0.03);
}

.line-no {
  flex: none;
  width: 52px;
  padding-right: 12px;
  text-align: right;
  color: #3f4a60;
  user-select: none;
}

.line-text {
  white-space: pre;
  color: #b7c3d9;
}
</style>
