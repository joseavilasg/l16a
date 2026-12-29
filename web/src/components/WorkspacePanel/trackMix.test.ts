import { describe, expect, it } from "vitest";
import { DEFAULT_TRACK_MIX_STATE, type TrackMixMap, trackMixReducer } from "./trackMix";

function sync(fileIds: string[]): TrackMixMap {
  return trackMixReducer({}, { fileIds, type: "syncFiles" });
}

describe("trackMixReducer", () => {
  it("adds defaults for new files without recreating existing rows", () => {
    const initial = sync(["a", "b"]);
    const withGain = trackMixReducer(initial, { fileId: "a", type: "setGain", value: 3 });
    expect(withGain.a?.gain).toBe(3);
    expect(trackMixReducer(withGain, { fileIds: ["a", "b"], type: "syncFiles" })).toBe(withGain);
    const withNew = trackMixReducer(withGain, {
      fileIds: ["a", "b", "c"],
      type: "syncFiles",
    });
    expect(withNew.c).toEqual(DEFAULT_TRACK_MIX_STATE);
    expect(withNew.a?.gain).toBe(3);
  });

  it("turns solo on by muting every other track and off by clearing mutes", () => {
    const initial = sync(["a", "b", "c"]);
    const soloed = trackMixReducer(initial, {
      fileId: "b",
      fileIds: ["a", "b", "c"],
      type: "toggleSolo",
    });
    expect(soloed.a).toMatchObject({ mute: true, solo: false });
    expect(soloed.b).toMatchObject({ mute: false, solo: true });
    expect(soloed.c).toMatchObject({ mute: true, solo: false });

    const cleared = trackMixReducer(soloed, {
      fileId: "b",
      fileIds: ["a", "b", "c"],
      type: "toggleSolo",
    });
    expect(Object.values(cleared).every((state) => !state.mute && !state.solo)).toBe(true);
  });

  it("toggling mute off clears another track's solo without touching other mutes", () => {
    const soloed = trackMixReducer(sync(["a", "b", "c"]), {
      fileId: "b",
      fileIds: ["a", "b", "c"],
      type: "toggleSolo",
    });
    const unmuted = trackMixReducer(soloed, {
      fileId: "a",
      fileIds: ["a", "b", "c"],
      type: "toggleMute",
    });
    expect(unmuted.a).toMatchObject({ mute: false, solo: false });
    expect(unmuted.b).toMatchObject({ mute: false, solo: false });
    expect(unmuted.c).toMatchObject({ mute: true, solo: false });
  });

  it("muting the soloed track exits solo and leaves the rest audible", () => {
    const soloed = trackMixReducer(sync(["a", "b"]), {
      fileId: "a",
      fileIds: ["a", "b"],
      type: "toggleSolo",
    });
    const muted = trackMixReducer(soloed, {
      fileId: "a",
      fileIds: ["a", "b"],
      type: "toggleMute",
    });
    expect(muted.a).toMatchObject({ mute: true, solo: false });
    expect(muted.b).toMatchObject({ mute: false, solo: true });
  });

  it("auto-solos the other track when one of two tracks is muted", () => {
    const muted = trackMixReducer(sync(["a", "b"]), {
      fileId: "a",
      fileIds: ["a", "b"],
      type: "toggleMute",
    });
    expect(muted.a).toMatchObject({ mute: true, solo: false });
    expect(muted.b).toMatchObject({ mute: false, solo: true });

    const unmuted = trackMixReducer(muted, {
      fileId: "a",
      fileIds: ["a", "b"],
      type: "toggleMute",
    });
    expect(unmuted.a).toMatchObject({ mute: false, solo: false });
    expect(unmuted.b).toMatchObject({ mute: false, solo: false });
  });

  it("auto-solos the last audible track after muting all the others", () => {
    let state = sync(["a", "b", "c"]);
    state = trackMixReducer(state, {
      fileId: "a",
      fileIds: ["a", "b", "c"],
      type: "toggleMute",
    });
    expect(state.c?.solo).toBe(false);
    state = trackMixReducer(state, {
      fileId: "b",
      fileIds: ["a", "b", "c"],
      type: "toggleMute",
    });
    expect(state.a).toMatchObject({ mute: true, solo: false });
    expect(state.b).toMatchObject({ mute: true, solo: false });
    expect(state.c).toMatchObject({ mute: false, solo: true });

    const unmuted = trackMixReducer(state, {
      fileId: "a",
      fileIds: ["a", "b", "c"],
      type: "toggleMute",
    });
    expect(unmuted.a).toMatchObject({ mute: false, solo: false });
    expect(unmuted.b).toMatchObject({ mute: true, solo: false });
    expect(unmuted.c).toMatchObject({ mute: false, solo: false });
  });

  it("keeps the new track audible and clears solo when a third track is added", () => {
    let state = sync(["a", "b"]);
    state = trackMixReducer(state, {
      fileId: "a",
      fileIds: ["a", "b"],
      type: "toggleMute",
    });
    expect(state.b).toMatchObject({ mute: false, solo: true });
    state = trackMixReducer(state, {
      fileIds: ["a", "b", "c"],
      type: "syncFiles",
    });
    expect(state.a).toMatchObject({ mute: true, solo: false });
    expect(state.b).toMatchObject({ mute: false, solo: false });
    expect(state.c).toMatchObject({ mute: false, solo: false });
  });

  it("auto-solos the last audible track when one of two playing tracks is removed", () => {
    let state = sync(["a", "b", "c"]);
    state = trackMixReducer(state, {
      fileId: "a",
      fileIds: ["a", "b", "c"],
      type: "toggleMute",
    });
    state = trackMixReducer(state, {
      fileIds: ["a", "b"],
      type: "syncFiles",
    });
    expect(state.a).toMatchObject({ mute: true, solo: false });
    expect(state.b).toMatchObject({ mute: false, solo: true });
  });

  it("auto-solos the last audible track among four tracks", () => {
    let state = sync(["a", "b", "c", "d"]);
    for (const fileId of ["a", "b", "c"]) {
      state = trackMixReducer(state, {
        fileId,
        fileIds: ["a", "b", "c", "d"],
        type: "toggleMute",
      });
    }
    expect(state.d).toMatchObject({ mute: false, solo: true });
    expect(state.a?.mute).toBe(true);
    expect(state.b?.mute).toBe(true);
    expect(state.c?.mute).toBe(true);
  });

  it("unmutes the remaining rows when the only audible row is removed", () => {
    let state = sync(["a", "b", "virtual"]);
    state = trackMixReducer(state, {
      fileId: "a",
      fileIds: ["a", "b", "virtual"],
      type: "toggleMute",
    });
    state = trackMixReducer(state, {
      fileId: "b",
      fileIds: ["a", "b", "virtual"],
      type: "toggleMute",
    });
    expect(state.virtual).toMatchObject({ mute: false, solo: true });
    const afterRemoval = trackMixReducer(state, { fileIds: ["a", "b"], type: "syncFiles" });
    expect(afterRemoval).toEqual({
      a: { balance: 0, gain: 0, mute: false, solo: false },
      b: { balance: 0, gain: 0, mute: false, solo: false },
    });
  });

  it("unmutes all rows when hydrating a mix with every row muted", () => {
    const saved: TrackMixMap = {
      a: { balance: 0, gain: 0, mute: true, solo: false },
      b: { balance: 0, gain: 0, mute: true, solo: false },
    };
    const hydrated = trackMixReducer(sync(["a", "b"]), {
      fileIds: ["a", "b"],
      saved,
      type: "hydrate",
    });
    expect(hydrated).toEqual({
      a: { balance: 0, gain: 0, mute: false, solo: false },
      b: { balance: 0, gain: 0, mute: false, solo: false },
    });
  });

  it("updates gain and balance without changing mute or solo", () => {
    const state = trackMixReducer(sync(["a"]), { fileId: "a", type: "setBalance", value: -20 });
    const gained = trackMixReducer(state, { fileId: "a", type: "setGain", value: 6 });
    expect(gained.a).toEqual({ balance: -20, gain: 6, mute: false, solo: false });
  });

  it("hydrates saved rows, defaults missing ones and drops removed files", () => {
    const saved: TrackMixMap = {
      a: { balance: -20, gain: 3, mute: false, solo: true },
      b: { balance: 0, gain: 0, mute: true, solo: false },
      removed: { balance: 0, gain: 0, mute: true, solo: false },
    };
    const hydrated = trackMixReducer(sync(["a", "b"]), {
      fileIds: ["a", "b"],
      saved,
      type: "hydrate",
    });
    expect(hydrated).toEqual({
      a: { balance: -20, gain: 3, mute: false, solo: true },
      b: { balance: 0, gain: 0, mute: true, solo: false },
    });
    expect(trackMixReducer(hydrated, { fileIds: ["a", "b"], saved, type: "hydrate" })).toBe(
      hydrated,
    );
  });

  it("auto-solos the only audible row after hydrating a saved mix", () => {
    const saved: TrackMixMap = {
      a: { balance: 0, gain: 0, mute: true, solo: false },
      b: { balance: 0, gain: 0, mute: true, solo: false },
    };
    const hydrated = trackMixReducer(sync(["a", "b", "virtual"]), {
      fileIds: ["a", "b", "virtual"],
      saved,
      type: "hydrate",
    });
    expect(hydrated.virtual).toMatchObject({ mute: false, solo: true });
    expect(hydrated.a).toMatchObject({ mute: true, solo: false });
    expect(hydrated.b).toMatchObject({ mute: true, solo: false });
  });

  it("preserves a temporary virtual row across hydrations", () => {
    let state = sync(["a", "b", "virtual"]);
    state = trackMixReducer(state, {
      fileId: "a",
      fileIds: ["a", "b", "virtual"],
      type: "toggleMute",
    });
    state = trackMixReducer(state, {
      fileId: "b",
      fileIds: ["a", "b", "virtual"],
      type: "toggleMute",
    });
    state = trackMixReducer(state, { fileId: "virtual", type: "setGain", value: 6 });
    const saved: TrackMixMap = {
      a: { balance: 0, gain: 0, mute: true, solo: false },
      b: { balance: 0, gain: 0, mute: true, solo: false },
    };
    const hydrated = trackMixReducer(state, {
      fileIds: ["a", "b", "virtual"],
      saved,
      type: "hydrate",
    });
    expect(hydrated.virtual).toEqual({ balance: 0, gain: 6, mute: false, solo: true });
  });
});
