import { describe, expect, it, vi } from "vitest";
import {
  drawWaveform,
  MIN_VISIBLE_SAMPLES,
  minVisibleSpan,
  WAVEFORM_FULL_SCALE,
  type WaveformSource,
  waveformFromBuffer,
  waveformMode,
} from "./waveform";

function fakeBuffer(channels: number[][], sampleRate: number): AudioBuffer {
  const data = channels.map((channel) => Float32Array.from(channel));
  const frameCount = data[0]?.length ?? 0;
  return {
    duration: frameCount / sampleRate,
    getChannelData: (index: number) => data[index] ?? new Float32Array(frameCount),
    length: frameCount,
    numberOfChannels: data.length,
    sampleRate,
  } as unknown as AudioBuffer;
}

function sourceWith(channels: number[][], sampleRate = 1000): WaveformSource {
  const buffer = fakeBuffer(channels, sampleRate);
  const source = waveformFromBuffer(buffer);
  if (!source) {
    throw new Error("expected a waveform source");
  }
  return source;
}

function fakeContext() {
  return {
    arc: vi.fn(),
    beginPath: vi.fn(),
    clearRect: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: "",
    lineTo: vi.fn(),
    lineWidth: 1,
    moveTo: vi.fn(),
    stroke: vi.fn(),
    strokeStyle: "",
  };
}

describe("waveform helpers", () => {
  it("builds a signed source from decoded channels and caches it", () => {
    const buffer = fakeBuffer(
      [
        [-0.5, 0.25, 0.5, -0.25],
        [0.1, -0.2, 0.3, -0.4],
      ],
      1000,
    );
    const source = waveformFromBuffer(buffer);
    expect(source?.sampleRate).toBe(1000);
    expect(source?.frameCount).toBe(4);
    expect(source?.channels).toHaveLength(2);
    expect(source?.maxAmplitude).toBeCloseTo(0.5);
    expect(source?.duration).toBeCloseTo(0.004);
    expect(source?.levels[0]?.minValues[0]?.[0]).toBeCloseTo(-0.5);
    expect(source?.levels[0]?.maxValues[0]?.[0]).toBeCloseTo(0.5);
    expect(waveformFromBuffer(buffer)).toBe(source);
  });

  it("extracts one mono waveform from a multichannel buffer", () => {
    const buffer = fakeBuffer(
      [
        [0.5, -0.5, 0.5, -0.5],
        [0.1, 0.2, 0.3, 0.4],
        [-0.25, -0.25, 0.25, 0.25],
      ],
      1000,
    );
    const third = waveformFromBuffer(buffer, 3);
    expect(third?.channels).toHaveLength(1);
    expect(third?.channels[0]?.[0]).toBeCloseTo(-0.25);
    expect(third?.channels[0]?.[2]).toBeCloseTo(0.25);
    expect(third?.maxAmplitude).toBeCloseTo(0.25);
    expect(waveformFromBuffer(buffer, 3)).toBe(third);
    expect(waveformFromBuffer(buffer, 1)).not.toBe(third);
    expect(waveformFromBuffer(buffer)?.channels).toHaveLength(2);
  });

  it("rejects a buffer without decoded channel data", () => {
    const invalid = { duration: 1, sampleRate: 48000 } as unknown as AudioBuffer;
    expect(waveformFromBuffer(invalid)).toBeNull();
  });

  it("bounds the minimum zoom by the native sample rate", () => {
    const source = sourceWith([[0], [0]], 48000);
    expect(minVisibleSpan(source)).toBeCloseTo(MIN_VISIBLE_SAMPLES / 48000);
    expect(minVisibleSpan(null)).toBeCloseTo(MIN_VISIBLE_SAMPLES / 48000);
  });

  it("switches to stems only once samples are spaced apart", () => {
    const source = sourceWith([Array.from({ length: 2000 }, () => 0.1)], 1000);
    expect(waveformMode(source, 2, 1000)).toBe("stems");
    expect(waveformMode(source, 2, 999)).toBe("dense");
    expect(waveformMode(source, 0, 1000)).toBe("dense");
  });

  it("draws dense signed min/max bars with the shared scale", () => {
    const context = fakeContext();
    const source = sourceWith([[-0.5, 0.5, 0.25, -0.25]], 1000);
    drawWaveform(context as unknown as CanvasRenderingContext2D, source, {
      color: "#0095ff",
      displayScale: WAVEFORM_FULL_SCALE / 0.5,
      height: 52,
      visibleSpan: 0.004,
      visibleStart: 0,
      width: 1,
    });
    expect(context.fillRect).toHaveBeenCalledTimes(1);
    const call = context.fillRect.mock.calls[0];
    expect(call?.[0]).toBe(0);
    expect(call?.[1]).toBeCloseTo(2);
    expect(call?.[3]).toBeCloseTo(48);
    expect(context.fillStyle).toBe("#0095ff");
  });

  it("uses the pyramid level when the visible range is dense", () => {
    const context = fakeContext();
    const source = sourceWith(
      [Array.from({ length: 2000 }, (_, index) => (index % 2 === 0 ? 0.5 : -0.5))],
      1000,
    );
    drawWaveform(context as unknown as CanvasRenderingContext2D, source, {
      color: "#0095ff",
      displayScale: WAVEFORM_FULL_SCALE / 0.5,
      height: 52,
      visibleSpan: 1,
      visibleStart: 0,
      width: 2,
    });
    expect(context.fillRect).toHaveBeenCalledTimes(2);
  });

  it("draws signed sample stems with circular heads at sample zoom", () => {
    const context = fakeContext();
    const source = sourceWith([[0.5, -0.25]], 1000);
    drawWaveform(context as unknown as CanvasRenderingContext2D, source, {
      color: "#0095ff",
      displayScale: WAVEFORM_FULL_SCALE / 0.5,
      height: 52,
      visibleSpan: 0.002,
      visibleStart: 0,
      width: 200,
    });
    expect(context.arc).toHaveBeenCalledTimes(2);
    const arcs = context.arc.mock.calls;
    expect(arcs[0]?.[0]).toBeCloseTo(0);
    expect(arcs[0]?.[1]).toBeCloseTo(2);
    expect(arcs[1]?.[0]).toBeCloseTo(100);
    expect(arcs[1]?.[1]).toBeCloseTo(38);
    expect(context.stroke).toHaveBeenCalled();
    expect(context.fill).toHaveBeenCalled();
  });

  it("skips rendering when the canvas has no size", () => {
    const context = fakeContext();
    const source = sourceWith([[0.5]], 1000);
    drawWaveform(context as unknown as CanvasRenderingContext2D, source, {
      color: "#0095ff",
      displayScale: 1,
      height: 0,
      visibleSpan: 0.001,
      visibleStart: 0,
      width: 10,
    });
    expect(context.clearRect).not.toHaveBeenCalled();
  });
});
