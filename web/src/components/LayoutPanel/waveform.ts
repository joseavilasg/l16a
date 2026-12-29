export const WAVEFORM_FULL_SCALE = 24;
export const MIN_VISIBLE_SAMPLES = 16;
const PYRAMID_BASE_BLOCK = 64;
const PYRAMID_FACTOR = 4;
const DIRECT_SCAN_LIMIT = 256;
const MIN_STEM_SPACING = 0.5;
const MAX_CHANNELS = 2;

export interface WaveformLevel {
  blockSize: number;
  minValues: readonly Float32Array[];
  maxValues: readonly Float32Array[];
}

export interface WaveformSource {
  sampleRate: number;
  duration: number;
  frameCount: number;
  channels: readonly Float32Array[];
  maxAmplitude: number;
  levels: readonly WaveformLevel[];
}

export interface WaveformDrawOptions {
  visibleStart: number;
  visibleSpan: number;
  width: number;
  height: number;
  displayScale: number;
  color: string;
  separatorColor?: string;
}

const waveformCache = new WeakMap<AudioBuffer, Map<number | null, WaveformSource | null>>();

function waveformCacheFor(buffer: AudioBuffer): Map<number | null, WaveformSource | null> {
  let cache = waveformCache.get(buffer);
  if (!cache) {
    cache = new Map<number | null, WaveformSource | null>();
    waveformCache.set(buffer, cache);
  }
  return cache;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function buildBaseLevel(
  channels: readonly Float32Array[],
  frameCount: number,
  blockSize: number,
): WaveformLevel {
  const count = Math.max(1, Math.ceil(frameCount / blockSize));
  const minValues = channels.map(() => new Float32Array(count));
  const maxValues = channels.map(() => new Float32Array(count));
  channels.forEach((channel, channelIndex) => {
    const minArray = minValues[channelIndex];
    const maxArray = maxValues[channelIndex];
    if (!minArray || !maxArray) {
      return;
    }
    for (let block = 0; block < count; block += 1) {
      const from = block * blockSize;
      const to = Math.min(frameCount, from + blockSize);
      let min = 0;
      let max = 0;
      if (from < to) {
        min = channel[from] ?? 0;
        max = min;
        for (let index = from + 1; index < to; index += 1) {
          const value = channel[index] ?? 0;
          if (value < min) {
            min = value;
          }
          if (value > max) {
            max = value;
          }
        }
      }
      minArray[block] = min;
      maxArray[block] = max;
    }
  });
  return { blockSize, maxValues, minValues };
}

function buildCoarserLevel(previous: WaveformLevel, factor: number): WaveformLevel {
  const blockSize = previous.blockSize * factor;
  const count = Math.max(1, Math.ceil((previous.minValues[0]?.length ?? 0) / factor));
  const minValues = previous.minValues.map(() => new Float32Array(count));
  const maxValues = previous.maxValues.map(() => new Float32Array(count));
  previous.minValues.forEach((sourceMinValues, channelIndex) => {
    const sourceMaxValues = previous.maxValues[channelIndex];
    const targetMinValues = minValues[channelIndex];
    const targetMaxValues = maxValues[channelIndex];
    if (!sourceMaxValues || !targetMinValues || !targetMaxValues) {
      return;
    }
    for (let block = 0; block < count; block += 1) {
      const from = block * factor;
      const to = Math.min(sourceMinValues.length, from + factor);
      let min = sourceMinValues[from] ?? 0;
      let max = sourceMaxValues[from] ?? 0;
      for (let index = from + 1; index < to; index += 1) {
        min = Math.min(min, sourceMinValues[index] ?? 0);
        max = Math.max(max, sourceMaxValues[index] ?? 0);
      }
      targetMinValues[block] = min;
      targetMaxValues[block] = max;
    }
  });
  return { blockSize, maxValues, minValues };
}

function buildLevels(channels: readonly Float32Array[], frameCount: number): WaveformLevel[] {
  const levels: WaveformLevel[] = [];
  if (channels.length === 0 || frameCount <= 0) {
    return levels;
  }
  let level = buildBaseLevel(channels, frameCount, PYRAMID_BASE_BLOCK);
  levels.push(level);
  while (level.blockSize < frameCount) {
    level = buildCoarserLevel(level, PYRAMID_FACTOR);
    levels.push(level);
  }
  return levels;
}

export function waveformFromBuffer(
  buffer: AudioBuffer,
  channelIndex: number | null = null,
): WaveformSource | null {
  const cache = waveformCacheFor(buffer);
  if (cache.has(channelIndex)) {
    return cache.get(channelIndex) ?? null;
  }
  if (
    typeof buffer.getChannelData !== "function" ||
    typeof buffer.sampleRate !== "number" ||
    buffer.sampleRate <= 0
  ) {
    cache.set(channelIndex, null);
    return null;
  }
  const channels: Float32Array[] = [];
  if (channelIndex !== null) {
    const channelCount = Math.max(1, buffer.numberOfChannels || 1);
    const selected = Math.min(Math.max(1, Math.floor(channelIndex)), channelCount);
    channels.push(buffer.getChannelData(selected - 1));
  } else {
    const channelCount = Math.min(MAX_CHANNELS, Math.max(1, buffer.numberOfChannels || 1));
    for (let index = 0; index < channelCount; index += 1) {
      channels.push(buffer.getChannelData(index));
    }
  }
  const frameCount = Math.max(0, buffer.length || channels[0]?.length || 0);
  const levels = buildLevels(channels, frameCount);
  let maxAmplitude = 0;
  const base = levels[0];
  base?.minValues.forEach((minValues, channelIndex) => {
    const maxValues = base.maxValues[channelIndex];
    if (!maxValues) {
      return;
    }
    for (let index = 0; index < minValues.length; index += 1) {
      maxAmplitude = Math.max(
        maxAmplitude,
        Math.abs(minValues[index] ?? 0),
        Math.abs(maxValues[index] ?? 0),
      );
    }
  });
  const source: WaveformSource = {
    channels,
    duration: buffer.duration > 0 ? buffer.duration : frameCount / buffer.sampleRate,
    frameCount,
    levels,
    maxAmplitude: clamp(maxAmplitude, 0, 1),
    sampleRate: buffer.sampleRate,
  };
  cache.set(channelIndex, source);
  return source;
}

export function minVisibleSpan(source: WaveformSource | null): number {
  const sampleRate = source?.sampleRate ?? 48000;
  return MIN_VISIBLE_SAMPLES / sampleRate;
}

function chooseLevel(source: WaveformSource, samplesPerPixel: number): WaveformLevel | null {
  let chosen: WaveformLevel | null = null;
  for (const level of source.levels) {
    if (level.blockSize <= samplesPerPixel) {
      chosen = level;
    }
  }
  return chosen;
}

function drawDenseChannel(
  context: CanvasRenderingContext2D,
  channel: Float32Array,
  source: WaveformSource,
  center: number,
  options: WaveformDrawOptions,
): void {
  const width = Math.max(1, Math.ceil(options.width));
  const samplesPerPixel = (options.visibleSpan * source.sampleRate) / width;
  const level = samplesPerPixel > DIRECT_SCAN_LIMIT ? chooseLevel(source, samplesPerPixel) : null;
  const channelIndex = source.channels.indexOf(channel);
  const levelMinValues = level?.minValues[channelIndex];
  const levelMaxValues = level?.maxValues[channelIndex];

  for (let x = 0; x < width; x += 1) {
    const timeFrom = options.visibleStart + (x / width) * options.visibleSpan;
    const timeTo = options.visibleStart + ((x + 1) / width) * options.visibleSpan;
    const sampleFrom = Math.max(0, Math.floor(timeFrom * source.sampleRate));
    const sampleTo = Math.min(
      source.frameCount,
      Math.max(sampleFrom + 1, Math.ceil(timeTo * source.sampleRate)),
    );
    if (sampleFrom >= source.frameCount || sampleTo <= sampleFrom) {
      continue;
    }
    let min = 0;
    let max = 0;
    if (levelMinValues && levelMaxValues) {
      const fromBlock = Math.max(0, Math.floor(sampleFrom / level.blockSize));
      const toBlock = Math.min(
        levelMinValues.length,
        Math.max(fromBlock + 1, Math.ceil(sampleTo / level.blockSize)),
      );
      min = levelMinValues[fromBlock] ?? 0;
      max = levelMaxValues[fromBlock] ?? 0;
      for (let block = fromBlock + 1; block < toBlock; block += 1) {
        min = Math.min(min, levelMinValues[block] ?? 0);
        max = Math.max(max, levelMaxValues[block] ?? 0);
      }
    } else {
      min = channel[sampleFrom] ?? 0;
      max = min;
      for (let index = sampleFrom + 1; index < sampleTo; index += 1) {
        const value = channel[index] ?? 0;
        if (value < min) {
          min = value;
        }
        if (value > max) {
          max = value;
        }
      }
    }
    const top = center - Math.max(0, max) * options.displayScale;
    const bottom = center - Math.min(0, min) * options.displayScale;
    const barTop = Math.min(top, bottom);
    const barHeight = Math.max(1, Math.abs(bottom - top));
    context.fillRect(x, barTop, 1, barHeight);
  }
}

function drawStemChannel(
  context: CanvasRenderingContext2D,
  channel: Float32Array,
  source: WaveformSource,
  center: number,
  spacing: number,
  options: WaveformDrawOptions,
): void {
  const first = Math.max(0, Math.floor(options.visibleStart * source.sampleRate) - 1);
  const last = Math.min(
    source.frameCount - 1,
    Math.ceil((options.visibleStart + options.visibleSpan) * source.sampleRate) + 1,
  );
  const radius = clamp(spacing * 0.08, 0.8, 1.8);
  context.beginPath();
  for (let index = first; index <= last; index += 1) {
    const time = index / source.sampleRate;
    const x = ((time - options.visibleStart) / options.visibleSpan) * options.width;
    if (x < -1 || x > options.width + 1) {
      continue;
    }
    const value = channel[index] ?? 0;
    const y = center - value * options.displayScale;
    context.moveTo(x, center);
    context.lineTo(x, y);
  }
  context.stroke();
  context.beginPath();
  for (let index = first; index <= last; index += 1) {
    const time = index / source.sampleRate;
    const x = ((time - options.visibleStart) / options.visibleSpan) * options.width;
    if (x < -1 || x > options.width + 1) {
      continue;
    }
    const value = channel[index] ?? 0;
    const y = center - value * options.displayScale;
    context.moveTo(x + radius, y);
    context.arc(x, y, radius, 0, Math.PI * 2);
  }
  context.fill();
}

export function waveformMode(
  source: WaveformSource,
  visibleSpan: number,
  width: number,
): "dense" | "stems" {
  if (width <= 0 || visibleSpan <= 0) {
    return "dense";
  }
  const visibleSamples = visibleSpan * source.sampleRate;
  const spacing = width / Math.max(1, visibleSamples);
  return spacing >= MIN_STEM_SPACING ? "stems" : "dense";
}

export function drawWaveform(
  context: CanvasRenderingContext2D,
  source: WaveformSource,
  options: WaveformDrawOptions,
): void {
  const channels = source.channels.slice(0, MAX_CHANNELS);
  if (channels.length === 0 || options.width <= 0 || options.height <= 0) {
    return;
  }
  const laneHeight = options.height / channels.length;
  const mode = waveformMode(source, options.visibleSpan, options.width);
  const visibleSamples = Math.max(1, options.visibleSpan * source.sampleRate);
  const spacing = options.width / visibleSamples;
  const separatorColor = options.separatorColor ?? "rgba(0, 0, 0, 0.25)";

  context.clearRect(0, 0, options.width, options.height);
  if (channels.length > 1) {
    context.strokeStyle = separatorColor;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(0, laneHeight);
    context.lineTo(options.width, laneHeight);
    context.stroke();
  }

  context.fillStyle = options.color;
  context.strokeStyle = options.color;
  context.lineWidth = 1;
  channels.forEach((channel, index) => {
    const center = laneHeight * index + laneHeight / 2;
    context.strokeStyle = separatorColor;
    context.beginPath();
    context.moveTo(0, center);
    context.lineTo(options.width, center);
    context.stroke();
    context.strokeStyle = options.color;
    if (mode === "stems") {
      drawStemChannel(context, channel, source, center, spacing, options);
    } else {
      drawDenseChannel(context, channel, source, center, options);
    }
  });
}
