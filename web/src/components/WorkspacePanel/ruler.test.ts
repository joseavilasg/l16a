import { describe, expect, it } from "vitest";
import { formatRulerTime, rulerStep, rulerTicks } from "./WorkspacePanel";

describe("ruler ticks", () => {
  it("uses microsecond precision at sample zoom", () => {
    const step = rulerStep(16 / 48000);
    expect(step).toBe(0.0001);
    expect(formatRulerTime(166.4885, step)).toBe("02:46.4885");
    expect(formatRulerTime(59.99999, 0.0001)).toBe("01:00.0000");
  });

  it("produces distinct tick times at maximum zoom", () => {
    const visibleStart = 106.84;
    const visibleSpan = 16 / 48000;
    const ticks = rulerTicks(visibleStart, visibleSpan);
    const times = ticks.map((tick) => tick.time.toString());
    expect(new Set(times).size).toBe(times.length);
    expect(ticks.every((tick) => tick.percent >= -0.01 && tick.percent <= 100.01)).toBe(true);
  });

  it("keeps ordinary labels spaced in minutes and seconds", () => {
    const ticks = rulerTicks(0, 175);
    const labels = ticks.flatMap((tick) => (tick.label ? [tick.label] : []));
    expect(labels.length).toBeLessThanOrEqual(6);
    expect(labels[0]).toBe("00:00");
  });
});
