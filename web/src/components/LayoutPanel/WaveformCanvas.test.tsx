import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WaveformCanvas } from "./WaveformCanvas";
import { waveformFromBuffer } from "./waveform";

function fakeBuffer(): AudioBuffer {
  const data = Float32Array.from([-0.5, 0.25, 0.5, -0.25]);
  return {
    duration: 0.004,
    getChannelData: () => data,
    length: data.length,
    numberOfChannels: 1,
    sampleRate: 1000,
  } as unknown as AudioBuffer;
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
    setTransform: vi.fn(),
    stroke: vi.fn(),
    strokeStyle: "",
  };
}

let intersectionCallback: IntersectionObserverCallback | null = null;

class FakeIntersectionObserver {
  disconnect = vi.fn();
  observe = vi.fn();
  unobserve = vi.fn();
  root = null;
  rootMargin = "";
  thresholds = [];

  constructor(callback: IntersectionObserverCallback) {
    intersectionCallback = callback;
  }

  takeRecords = () => [];
}

describe("WaveformCanvas", () => {
  const context = fakeContext();
  let clientWidth = 200;
  let clientHeight = 50;

  beforeEach(() => {
    intersectionCallback = null;
    clientWidth = 200;
    clientHeight = 50;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => clientWidth);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => clientHeight);
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps the canvas backing store when only the visible range changes", () => {
    const source = waveformFromBuffer(fakeBuffer());
    if (!source) {
      throw new Error("expected a waveform source");
    }
    const { container, rerender } = render(
      <WaveformCanvas
        color="#000"
        displayScale={1}
        visibleSpan={0.004}
        visibleStart={0}
        waveform={source}
      />,
    );
    const canvas = container.querySelector("canvas");
    if (!canvas) {
      throw new Error("expected a canvas");
    }
    expect(canvas.width).toBe(200);
    expect(canvas.height).toBe(50);
    const draws = context.clearRect.mock.calls.length;
    let widthChanges = 0;
    Object.defineProperty(canvas, "width", {
      configurable: true,
      get: () => 200,
      set: () => {
        widthChanges += 1;
      },
    });

    rerender(
      <WaveformCanvas
        color="#000"
        displayScale={1}
        visibleSpan={0.002}
        visibleStart={0.001}
        waveform={source}
      />,
    );
    expect(widthChanges).toBe(0);
    expect(context.clearRect.mock.calls.length).toBeGreaterThan(draws);
  });

  it("skips drawing rows outside the viewport until they return", () => {
    const source = waveformFromBuffer(fakeBuffer());
    if (!source) {
      throw new Error("expected a waveform source");
    }
    const { container, rerender } = render(
      <WaveformCanvas
        color="#000"
        displayScale={1}
        visibleSpan={0.004}
        visibleStart={0}
        waveform={source}
      />,
    );
    const draws = context.clearRect.mock.calls.length;

    act(() => {
      intersectionCallback?.(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    rerender(
      <WaveformCanvas
        color="#000"
        displayScale={1}
        visibleSpan={0.002}
        visibleStart={0.001}
        waveform={source}
      />,
    );
    expect(context.clearRect.mock.calls.length).toBe(draws);

    act(() => {
      intersectionCallback?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(context.clearRect.mock.calls.length).toBeGreaterThan(draws);
    expect(container.querySelector("canvas")).toBeInTheDocument();
  });
});
