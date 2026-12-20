export interface GroupMeta {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  icon: string;
}

export const GROUP_ORDER = [
  "optimizer-bands",
  "regulator-bands",
  "bass",
  "regulator",
  "spatial",
  "system",
] as const;

export const GROUP_META: Record<string, GroupMeta> = {
  "optimizer-bands": {
    id: "optimizer-bands",
    title: "音频优化频段",
    subtitle: "audio-optimizer-bands",
    description: "20 个频段的左右声道优化增益，决定扬声器的基础频响曲线。",
    icon: "equalizer",
  },
  "regulator-bands": {
    id: "regulator-bands",
    title: "调节器频段阈值",
    subtitle: "regulator-tuning",
    description: "逐频段设置动态调节器的低阈值、高阈值与独立频段开关。",
    icon: "sliders",
  },
  bass: {
    id: "bass",
    title: "低音与虚拟低音",
    subtitle: "virtual-bass · bass-enhancer · mbdrc",
    description: "虚拟低音、低音增强、低音提取与多频段动态范围控制参数。",
    icon: "wave",
  },
  regulator: {
    id: "regulator",
    title: "调节器与齿音抑制",
    subtitle: "regulator · sibilance · complex-eq",
    description: "动态调节器、齿音抑制、复数均衡器与压力/失真控制。",
    icon: "shield",
  },
  spatial: {
    id: "spatial",
    title: "声场与混音矩阵",
    subtitle: "virtualizer · output-mode",
    description: "虚拟器模式、扬声器角度、音量模型与输出混音矩阵。",
    icon: "orbit",
  },
  system: {
    id: "system",
    title: "系统开关与动态优化",
    subtitle: "enable flags · dynamic speaker optimization",
    description: "音频优化器、音量均衡、高通滤波器与动态扬声器优化。",
    icon: "toggle",
  },
};

export const TAG_LABELS: Record<string, string> = {
  // bands
  band_optimizer: "优化频段",
  band_regulator: "调节频段",
  // bass
  "bass-enhancer-boost": "低音增强量",
  "bass-enhancer-cutoff-frequency": "低音增强截止频率",
  "bass-enhancer-width": "低音增强宽度",
  "bass-extraction-cutoff-frequency": "低音提取截止频率",
  "virtual-bass-mode": "虚拟低音模式",
  "virtual-bass-overall-gain": "虚拟低音总增益",
  "virtual-bass-slope-gain": "虚拟低音斜率增益",
  "virtual-bass-mix-freqs": "虚拟低音混合频段",
  "virtual-bass-src-freqs": "虚拟低音源频段",
  "virtual-bass-subgains": "虚拟低音分次谐波",
  "virtual-bass-harmgains": "虚拟低音谐波增益",
  "virtual-bass-hybgains": "虚拟低音混合增益",
  "virtual-bass-rolloff-gain": "虚拟低音滚降增益",
  "virtual-bass-blend-linear-gain": "虚拟低音线性混合增益",
  "virtual-bass-blend-linear-gain-separated": "虚拟低音分声道线性混合",
  "virtual-bass-mix-frequency": "虚拟低音混合频率",
  "virtual-bass-compressor-tuning": "虚拟低音压缩器调音",
  "bass-mbdrc-tuning": "低音多频段动态控制",
  "bass-mbdrc-enable": "低音动态控制开关",
  "bass-extraction-enable": "低音提取开关",
  // regulator
  "regulator-enable": "调节器开关",
  "regulator-overdrive": "调节器过载",
  "regulator-timbre-preservation": "音色保留量",
  "regulator-stress-amount": "压力处理量",
  "regulator-distortion-slope": "失真斜率",
  "regulator-speaker-dist-enable": "扬声器失真调节开关",
  "regulator-sibilance-suppress-enable": "齿音抑制开关",
  "regulator-sibilance-suppress-amounts-left": "齿音抑制量（左）",
  "regulator-sibilance-suppress-amounts-right": "齿音抑制量（右）",
  "regulator-sibilance-suppress-amounts-left-surround": "齿音抑制量（左环绕）",
  "regulator-sibilance-suppress-amounts-right-surround": "齿音抑制量（右环绕）",
  "complex-equalizer-tuning-left": "复数均衡器调音（左）",
  "complex-equalizer-tuning-right": "复数均衡器调音（右）",
  "complex-equalizer-tuning-left-surround": "复数均衡器调音（左环绕）",
  "complex-equalizer-tuning-right-surround": "复数均衡器调音（右环绕）",
  "complex-equalizer-enable": "复数均衡器开关",
  // spatial
  "height-filter-mode": "高度滤波模式",
  "speaker-virtualizer-mode": "扬声器虚拟器模式",
  "advanced-speaker-virtualizer-start-bin": "虚拟器起始频点",
  "advanced-speaker-virtualizer-rendering-config": "虚拟器渲染配置",
  "output-mode": "输出模式",
  mix_matrix: "混音矩阵",
  element: "矩阵元素",
  "virtualizer-front-speaker-angle": "前置扬声器角度",
  "virtualizer-height-speaker-angle": "高度扬声器角度",
  "virtualizer-surround-speaker-angle": "环绕扬声器角度",
  "virtualizer-rear-surround-speaker-angle": "后环绕扬声器角度",
  "virtualizer-rear-height-speaker-angle": "后高度扬声器角度",
  "volume-modeler-calibration": "音量建模校准",
  // system
  "audio-optimizer-enable": "音频优化器开关",
  "volume-leveler-compressor-enable": "音量均衡压缩器开关",
  "high-pass-filter-enable": "高通滤波器开关",
  "high-pass-filter-cutoff-frequency-index": "高通截止频率索引",
  "dynamic-speaker-optimization-steering-enable": "动态扬声器优化引导",
  "dynamic-speaker-optimization-amount": "动态扬声器优化量",
  "dynamic-speaker-optimization-speaker-interval": "动态优化间隔",
};

export const ATTR_LABELS: Record<string, string> = {
  value: "值",
  gain_left: "左声道增益",
  gain_right: "右声道增益",
  gain_left_surround: "左环绕增益",
  gain_right_surround: "右环绕增益",
  threshold_low: "低阈值",
  threshold_high: "高阈值",
  isolated_band: "独立频段",
  frequency_low: "低频",
  frequency_high: "高频",
  harmonic_2: "二次谐波",
  harmonic_3: "三次谐波",
  harmonic_4: "四次谐波",
};

/** Compact column labels used by the band tables. */
export const BAND_COLUMN_LABELS: Record<string, string> = {
  gain_left: "gain_left",
  gain_right: "gain_right",
  threshold_low: "threshold_low",
  threshold_high: "threshold_high",
  isolated_band: "isolated_band",
};

export function tagLabel(tag: string): string {
  return TAG_LABELS[tag] ?? tag;
}

export function attrLabel(attr: string): string {
  return ATTR_LABELS[attr] ?? attr;
}

export function orientationLabel(orientation: string | undefined): string {
  switch (orientation) {
    case "0":
      return "竖屏";
    case "1":
      return "横屏";
    case "2":
      return "耳机 / 其他";
    default:
      return orientation ? `方向 ${orientation}` : "—";
  }
}

export function endpointLabel(endpointType: string | undefined): string {
  switch (endpointType) {
    case "speaker":
      return "扬声器";
    case "headphone":
      return "耳机";
    case "other":
      return "其他设备";
    default:
      return endpointType ?? "未知";
  }
}

export function tuningDisplayName(name: string): string {
  switch (name) {
    case "speaker_landscape":
      return "横屏扬声器";
    case "speaker_portrait":
      return "竖屏扬声器";
    case "headphone":
      return "耳机";
    case "unknown":
      return "其他 / 未知设备";
    default:
      return name;
  }
}
