import {
  buildMeasuredChannelData,
  type MeasuredChannelData,
  type MeasurementOutput,
} from "../core/measurement";

/**
 * Browser audio measurement helpers: plays looping pink noise through only one
 * output channel and averages microphone FFT frames into a frequency response.
 */

const FFT_SIZE = 32768;
const SETTLE_MS = 420;
const DURATION_MS = 3000;
const FRAME_INTERVAL_MS = 70;
const PLAYBACK_GAIN = 0.24;
const NOISE_FLOOR_DB = -160;

export interface MeasureOptions {
  onProgress?: (ratio: number) => void;
  signal?: AbortSignal;
}

export interface StereoMeasureResult {
  left: MeasuredChannelData;
  right: MeasuredChannelData;
}

export function isMicrophoneSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.AudioContext !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function createPinkNoiseMono(ctx: AudioContext): Float32Array {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 2));
  const data = new Float32Array(length);
  // Paul Kellet's economy pink noise filter.
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let peak = 0;
  for (let index = 0; index < length; index++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
    data[index] = pink;
    const magnitude = Math.abs(pink);
    if (magnitude > peak) peak = magnitude;
  }
  if (peak > 0) {
    const scale = 0.82 / peak;
    for (let index = 0; index < length; index++) data[index] *= scale;
  }
  return data;
}

function createStereoNoiseBuffer(ctx: AudioContext, output: MeasurementOutput): AudioBuffer {
  const mono = createPinkNoiseMono(ctx);
  const buffer = ctx.createBuffer(2, mono.length, ctx.sampleRate);
  if (output === "both") {
    buffer.getChannelData(0).set(mono);
    buffer.getChannelData(1).set(mono);
  } else {
    buffer.getChannelData(output === "left" ? 0 : 1).set(mono);
  }
  return buffer;
}

/** Independent pink noise per channel so both speakers can be measured at once. */
function createDualIndependentNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const left = createPinkNoiseMono(ctx);
  const right = createPinkNoiseMono(ctx);
  const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate);
  buffer.getChannelData(0).set(left);
  buffer.getChannelData(1).set(right);
  return buffer;
}

function createConfiguredAnalyser(ctx: AudioContext): AnalyserNode {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  analyser.smoothingTimeConstant = 0;
  analyser.minDecibels = NOISE_FLOOR_DB;
  analyser.maxDecibels = 0;
  return analyser;
}

function describeMicError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "麦克风权限被拒绝或被浏览器阻止。请允许麦克风权限后重试（页面需要通过 HTTPS 或 localhost 打开）。";
    }
    if (error.name === "NotFoundError") {
      return "没有检测到可用的麦克风设备。";
    }
    if (error.name === "NotReadableError") {
      return "麦克风正被其他应用占用，请关闭占用后重试。";
    }
    if (error.name === "OverconstrainedError") {
      return "当前麦克风不支持所需的采集参数。";
    }
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Plays pink noise through the selected channel (or both channels for overall
 * calibration) and captures the microphone response for roughly 3 seconds.
 */
export async function measureChannel(
  output: MeasurementOutput,
  options: MeasureOptions = {},
): Promise<MeasuredChannelData> {
  if (!isMicrophoneSupported()) {
    throw new Error(
      "当前环境不支持麦克风采集：请使用 Chrome / Edge，并通过 HTTPS 或 localhost 打开。",
    );
  }
  const { signal } = options;
  if (signal?.aborted) throw new DOMException("测量已取消", "AbortError");

  let ctx: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let source: AudioBufferSourceNode | null = null;
  let playbackGain: GainNode | null = null;
  let micSource: MediaStreamAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let mute: GainNode | null = null;

  try {
    ctx = new AudioContext();
    await ctx.resume().catch(() => undefined);

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (error) {
      throw new Error(describeMicError(error));
    }

    if (signal?.aborted) throw new DOMException("测量已取消", "AbortError");

    micSource = ctx.createMediaStreamSource(stream);
    analyser = createConfiguredAnalyser(ctx);
    // Route the microphone through a silent gain node so the analyser is
    // processed without creating an audible feedback loop.
    mute = ctx.createGain();
    mute.gain.value = 0;
    micSource.connect(analyser);
    analyser.connect(mute);
    mute.connect(ctx.destination);

    source = ctx.createBufferSource();
    source.buffer = createStereoNoiseBuffer(ctx, output);
    source.loop = true;
    playbackGain = ctx.createGain();
    const startTime = ctx.currentTime;
    playbackGain.gain.setValueAtTime(0, startTime);
    playbackGain.gain.linearRampToValueAtTime(PLAYBACK_GAIN, startTime + 0.12);
    source.connect(playbackGain);
    playbackGain.connect(ctx.destination);
    source.start();

    await sleep(SETTLE_MS);
    if (signal?.aborted) throw new DOMException("测量已取消", "AbortError");

    const binCount = analyser.frequencyBinCount;
    const frame = new Float32Array(binCount);
    const powerSum = new Float64Array(binCount);
    let frameCount = 0;
    const captureStart = performance.now();

    while (true) {
      if (signal?.aborted) throw new DOMException("测量已取消", "AbortError");
      analyser.getFloatFrequencyData(frame);
      for (let bin = 0; bin < binCount; bin++) {
        const db = frame[bin];
        if (Number.isFinite(db) && db > NOISE_FLOOR_DB) {
          powerSum[bin] += 10 ** (db / 10);
        }
      }
      frameCount++;
      const elapsed = performance.now() - captureStart;
      options.onProgress?.(Math.min(1, elapsed / DURATION_MS));
      if (elapsed >= DURATION_MS) break;
      await sleep(FRAME_INTERVAL_MS);
    }

    const bins = new Array<number>(binCount);
    const divisor = Math.max(1, frameCount);
    for (let bin = 0; bin < binCount; bin++) {
      bins[bin] = powerSum[bin] > 0 ? 10 * Math.log10(powerSum[bin] / divisor) : NOISE_FLOOR_DB;
    }
    options.onProgress?.(1);
    return buildMeasuredChannelData(bins, ctx.sampleRate, FFT_SIZE);
  } finally {
    try {
      source?.stop();
    } catch {
      // already stopped
    }
    source?.disconnect();
    playbackGain?.disconnect();
    micSource?.disconnect();
    analyser?.disconnect();
    mute?.disconnect();
    stream?.getTracks().forEach((track) => track.stop());
    if (ctx && ctx.state !== "closed") {
      await ctx.close().catch(() => undefined);
    }
  }
}

/**
 * Stereo-input simultaneous measurement: both speakers play independent pink
 * noise while the left and right microphone input channels are captured
 * separately (one stereo microphone or two microphones aimed at the speakers).
 */
export async function measureStereo(options: MeasureOptions = {}): Promise<StereoMeasureResult> {
  if (!isMicrophoneSupported()) {
    throw new Error(
      "当前环境不支持麦克风采集：请使用 Chrome / Edge，并通过 HTTPS 或 localhost 打开。",
    );
  }
  const { signal } = options;
  if (signal?.aborted) throw new DOMException("测量已取消", "AbortError");

  let ctx: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let source: AudioBufferSourceNode | null = null;
  let playbackGain: GainNode | null = null;
  let micSource: MediaStreamAudioSourceNode | null = null;
  let splitter: ChannelSplitterNode | null = null;
  let analyserLeft: AnalyserNode | null = null;
  let analyserRight: AnalyserNode | null = null;
  let mute: GainNode | null = null;

  try {
    ctx = new AudioContext();
    await ctx.resume().catch(() => undefined);

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 2 },
        },
      });
    } catch (error) {
      throw new Error(describeMicError(error));
    }

    if (signal?.aborted) throw new DOMException("测量已取消", "AbortError");

    micSource = ctx.createMediaStreamSource(stream);
    splitter = ctx.createChannelSplitter(2);
    analyserLeft = createConfiguredAnalyser(ctx);
    analyserRight = createConfiguredAnalyser(ctx);
    mute = ctx.createGain();
    mute.gain.value = 0;
    micSource.connect(splitter);
    splitter.connect(analyserLeft, 0);
    splitter.connect(analyserRight, 1);
    analyserLeft.connect(mute);
    analyserRight.connect(mute);
    mute.connect(ctx.destination);

    source = ctx.createBufferSource();
    source.buffer = createDualIndependentNoiseBuffer(ctx);
    source.loop = true;
    playbackGain = ctx.createGain();
    const startTime = ctx.currentTime;
    playbackGain.gain.setValueAtTime(0, startTime);
    playbackGain.gain.linearRampToValueAtTime(PLAYBACK_GAIN, startTime + 0.12);
    source.connect(playbackGain);
    playbackGain.connect(ctx.destination);
    source.start();

    await sleep(SETTLE_MS);
    if (signal?.aborted) throw new DOMException("测量已取消", "AbortError");

    const binCount = analyserLeft.frequencyBinCount;
    const frameLeft = new Float32Array(binCount);
    const frameRight = new Float32Array(binCount);
    const sumLeft = new Float64Array(binCount);
    const sumRight = new Float64Array(binCount);
    let frameCount = 0;
    const captureStart = performance.now();

    while (true) {
      if (signal?.aborted) throw new DOMException("测量已取消", "AbortError");
      analyserLeft.getFloatFrequencyData(frameLeft);
      analyserRight.getFloatFrequencyData(frameRight);
      for (let bin = 1; bin < binCount; bin++) {
        const leftDb = frameLeft[bin];
        if (Number.isFinite(leftDb) && leftDb > NOISE_FLOOR_DB) {
          sumLeft[bin] += 10 ** (leftDb / 10);
        }
        const rightDb = frameRight[bin];
        if (Number.isFinite(rightDb) && rightDb > NOISE_FLOOR_DB) {
          sumRight[bin] += 10 ** (rightDb / 10);
        }
      }
      frameCount++;
      const elapsed = performance.now() - captureStart;
      options.onProgress?.(Math.min(1, elapsed / DURATION_MS));
      if (elapsed >= DURATION_MS) break;
      await sleep(FRAME_INTERVAL_MS);
    }

    const divisor = Math.max(1, frameCount);
    const binsLeft = new Array<number>(binCount);
    const binsRight = new Array<number>(binCount);
    for (let bin = 0; bin < binCount; bin++) {
      binsLeft[bin] = sumLeft[bin] > 0 ? 10 * Math.log10(sumLeft[bin] / divisor) : NOISE_FLOOR_DB;
      binsRight[bin] = sumRight[bin] > 0 ? 10 * Math.log10(sumRight[bin] / divisor) : NOISE_FLOOR_DB;
    }

    const left = buildMeasuredChannelData(binsLeft, ctx.sampleRate, FFT_SIZE);
    const right = buildMeasuredChannelData(binsRight, ctx.sampleRate, FFT_SIZE);
    const aliveThreshold = NOISE_FLOOR_DB + 20;
    if (left.referenceLevel <= aliveThreshold || right.referenceLevel <= aliveThreshold) {
      throw new Error(
        "未检测到完整的双声道输入：请确认麦克风 / 声卡提供 2 个输入声道，并在系统声音设置中启用立体声输入后重试。",
      );
    }

    options.onProgress?.(1);
    return { left, right };
  } finally {
    try {
      source?.stop();
    } catch {
      // already stopped
    }
    source?.disconnect();
    playbackGain?.disconnect();
    micSource?.disconnect();
    splitter?.disconnect();
    analyserLeft?.disconnect();
    analyserRight?.disconnect();
    mute?.disconnect();
    stream?.getTracks().forEach((track) => track.stop());
    if (ctx && ctx.state !== "closed") {
      await ctx.close().catch(() => undefined);
    }
  }
}
