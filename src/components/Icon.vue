<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(
  defineProps<{
    name: string;
    size?: number | string;
    strokeWidth?: number;
  }>(),
  { size: 18, strokeWidth: 1.8 },
);

const ICONS: Record<string, string[]> = {
  logo: [
    "M2.5 12h3.2l2.1-6.5 3.6 13 3.1-10.5 2.1 6 1.4-2h3.5",
  ],
  mic: [
    "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z",
    "M19 10v1a7 7 0 0 1-14 0v-1",
    "M12 18v4",
    "M8 22h8",
  ],
  folder: [
    "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  ],
  save: [
    "M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z",
    "M17 21v-8H7v8",
    "M7 3v5h8",
  ],
  "save-as": [
    "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h6",
    "M14 2v6h6",
    "M18 15v6M15 18h6",
  ],
  code: ["m16 18 6-6-6-6", "m8 6-6 6 6 6"],
  speaker: [
    "M11 5 6 9H2v6h4l5 4V5z",
    "M19.07 4.93a10 10 0 0 1 0 14.14",
    "M15.54 8.46a5 5 0 0 1 0 7.07",
  ],
  headphones: [
    "M3 18v-6a9 9 0 0 1 18 0v6",
    "M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3z",
    "M3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z",
  ],
  device: [
    "M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z",
    "M8 21h8",
    "M12 17v4",
  ],
  sliders: [
    "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3",
    "M1 14h6M9 8h6M17 16h6",
  ],
  equalizer: [
    "M5 20v-6M5 10V4M12 20V9M12 5V4M19 20v-9M19 7V4",
    "M2 14h6M9 8h6M16 16h6",
  ],
  wave: [
    "M2 12c2.2 0 2.4-6 4.6-6s2.4 12 4.8 12 2.4-12 4.8-12S18.4 12 22 12",
  ],
  shield: ["M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z", "m9 12 2 2 4-4"],
  orbit: [
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
    "M3 12h18",
  ],
  toggle: [
    "M8 5h8a7 7 0 0 1 0 14H8A7 7 0 0 1 8 5z",
    "M16 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  ],
  layers: [
    "m12 2 10 5-10 5L2 7l10-5z",
    "m2 17 10 5 10-5",
    "m2 12 10 5 10-5",
  ],
  copy: [
    "M9 9h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2z",
    "M5 15H4a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1",
  ],
  check: ["m20 6-11 11-5-5"],
  x: ["M18 6 6 18", "M6 6l12 12"],
  alert: [
    "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z",
    "M12 9v4",
    "M12 17h.01",
  ],
  info: [
    "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
    "M12 16v-4",
    "M12 8h.01",
  ],
  reset: ["M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5"],
  trash: [
    "M3 6h18",
    "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
    "m19 6-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
    "M10 11v6M14 11v6",
  ],
  plus: ["M12 5v14M5 12h14"],
  minus: ["M5 12h14"],
  "chevron-down": ["m6 9 6 6 6-6"],
  "chevron-right": ["m9 18 6-6-6-6"],
  "arrow-right": ["M5 12h14", "m13 6 6 6-6 6"],
  search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.35-4.35"],
  wand: [
    "m12 3-1.9 5.8L4 10.7l6.1 1.9L12 18.5l1.9-5.9 6.1-1.9-6.1-1.9L12 3z",
    "M19 3v3M17.5 4.5h3",
    "M5 17v4M3 19h4",
  ],
  "file-text": [
    "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z",
    "M14 2v6h6",
    "M8 13h8M8 17h6",
  ],
  link: [
    "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
    "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  ],
  target: [
    "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
    "M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12z",
    "M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  ],
  "arrow-up": ["M12 19V5", "m5 12 7-7 7 7"],
  "arrow-down": ["M12 5v14", "m19 12-7 7-7-7"],
  keyboard: [
    "M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z",
    "M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8",
  ],
  external: ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
};

const paths = computed(() => ICONS[props.name] ?? ICONS.info);
</script>

<template>
  <svg
    xmlns="http://www.w3.org/2000/svg"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-for="(d, index) in paths" :key="index" :d="d" />
  </svg>
</template>
