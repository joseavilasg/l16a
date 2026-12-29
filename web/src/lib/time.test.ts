import { describe, expect, it } from "vitest";
import { formatNoteTime, snapTimeToSample } from "./time";

describe("note time helpers", () => {
  it("formats note timestamps with six decimals and carries seconds", () => {
    expect(formatNoteTime(0)).toBe("00:00.000000");
    expect(formatNoteTime(45)).toBe("00:45.000000");
    expect(formatNoteTime(59.9999999)).toBe("01:00.000000");
    expect(formatNoteTime(72001 / 48000)).toBe("00:01.500021");
  });

  it("snaps a time to the nearest sample at the timeline rate", () => {
    expect(snapTimeToSample(1.50003, 48000)).toBe(72001 / 48000);
    expect(snapTimeToSample(1.50001, 48000)).toBe(1.5);
    expect(snapTimeToSample(3, 0)).toBe(3);
  });
});
