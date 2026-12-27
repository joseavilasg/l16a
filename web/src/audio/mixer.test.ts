import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAudioContext, resetAudioFakes } from "../test/audioFakes";
import { WorkspaceMixer } from "./mixer";

function audioResponse(id: string, duration = 5): Response {
  return new Response(JSON.stringify({ duration, id }), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
}

function makeFetch(override?: (url: string) => Promise<Response>) {
  return vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (override) {
      return override(url);
    }
    const parts = url.split("/");
    return Promise.resolve(audioResponse(parts[parts.length - 2] ?? "audio"));
  });
}

function makeMixer(fetchImpl = makeFetch()) {
  const mixer = new WorkspaceMixer({
    contextFactory: () => new FakeAudioContext() as unknown as AudioContext,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  return { fetchImpl, mixer };
}

describe("WorkspaceMixer", () => {
  beforeEach(() => {
    resetAudioFakes();
  });

  it("starts every track at the same time and pauses with a shared position", async () => {
    const { mixer } = makeMixer();
    await expect(mixer.play(["sw", "res"], 0)).resolves.toBe(true);
    const context = FakeAudioContext.instances[0];
    expect(context?.sources).toHaveLength(2);
    expect(context?.sources.map((source) => source.started[0])).toEqual([
      { offset: 0, when: 0 },
      { offset: 0, when: 0 },
    ]);
    expect(context?.gains.map((gain) => gain.gain.value)).toEqual([1, 1]);
    expect(context?.panners.map((panner) => panner.pan.value)).toEqual([0, 0]);

    if (context) {
      context.currentTime = 1.5;
    }
    expect(mixer.getPosition()).toBe(1.5);
    expect(mixer.pause()).toBe(1.5);
    expect(mixer.getPosition()).toBe(1.5);
    expect(context?.sources.every((source) => source.stop.mock.calls.length > 0)).toBe(true);
  });

  it("decodes a multichannel source once and routes each channel row", async () => {
    const fetchImpl = makeFetch(() =>
      Promise.resolve(
        new Response(JSON.stringify({ channels: 4, duration: 5, id: "multi" }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
      ),
    );
    const { mixer } = makeMixer(fetchImpl);
    await expect(mixer.play(["multi::ch1", "multi::ch3"], 0)).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain("/api/files/multi/audio");
    expect(mixer.getBuffer("multi::ch1")).toBe(mixer.getBuffer("multi::ch4"));
    const context = FakeAudioContext.instances[0];
    expect(context?.sources).toHaveLength(2);
    expect(context?.splitters).toHaveLength(2);
    expect(context?.splitters[0]?.outputs).toBe(4);
    expect(context?.splitters[0]?.connections[0]).toEqual({
      outputIndex: 0,
      target: context?.gains[0],
    });
    expect(context?.splitters[1]?.connections[0]).toEqual({
      outputIndex: 2,
      target: context?.gains[1],
    });
  });

  it("applies gain, balance and mute live and to new sources", async () => {
    const { mixer } = makeMixer();
    mixer.setTrackState("sw", { balance: 50, gain: 6, muted: false });
    await mixer.play(["sw", "res"], 0);
    const context = FakeAudioContext.instances[0];
    expect(context?.gains[0]?.gain.value).toBeCloseTo(10 ** (6 / 20));
    expect(context?.panners[0]?.pan.value).toBe(0.5);

    mixer.setTrackState("sw", { balance: -200, gain: 6, muted: false });
    expect(context?.panners[0]?.pan.value).toBe(-1);
    mixer.setTrackState("sw", { balance: -200, gain: 6, muted: true });
    expect(context?.gains[0]?.gain.value).toBe(0);

    mixer.setTrackState("res", { balance: 0, gain: 0, muted: false });
    mixer.seek(1);
    const latest = context?.gains.at(-1);
    expect(latest?.gain.value).toBe(1);
  });

  it("seeks while playing by replacing sources at the new offset", async () => {
    const { mixer } = makeMixer();
    await mixer.play(["sw", "res"], 0);
    const context = FakeAudioContext.instances[0];
    if (context) {
      context.currentTime = 2;
    }
    mixer.seek(1);
    expect(context?.sources.at(-1)?.started[0]).toEqual({ offset: 1, when: 2 });
    expect(context?.sources.at(-2)?.started[0]).toEqual({ offset: 1, when: 2 });
    expect(mixer.getPosition()).toBe(1);

    mixer.pause();
    mixer.seek(3);
    expect(mixer.getPosition()).toBe(3);
    await mixer.play(["sw"], 3);
    expect(context?.sources.at(-1)?.started[0]?.offset).toBe(3);
  });

  it("stops playback when every source is past its buffer and resets cleanly", async () => {
    const { mixer } = makeMixer(makeFetch(() => Promise.resolve(audioResponse("sw", 2))));
    await expect(mixer.play(["sw"], 3)).resolves.toBe(false);
    expect(mixer.getPosition()).toBe(3);

    const { mixer: second } = makeMixer();
    await second.play(["sw"], 0);
    const context = FakeAudioContext.instances.at(-1);
    if (context?.sources[0]) {
      context.sources[0].stop.mockImplementation(() => {
        throw new Error("already stopped");
      });
    }
    second.reset();
    expect(second.getPosition()).toBe(0);
    expect(second.pause()).toBe(0);
  });

  it("retries transient audio failures automatically", async () => {
    let calls = 0;
    const fetchImpl = makeFetch(() => {
      calls += 1;
      if (calls <= 2) {
        return Promise.resolve(new Response("missing", { status: 500 }));
      }
      return Promise.resolve(audioResponse("sw"));
    });
    const { mixer } = makeMixer(fetchImpl);
    await mixer.ensureLoaded(["sw"]);
    expect(calls).toBe(3);
    expect(mixer.getBuffer("sw")).not.toBeNull();
    expect(mixer.getLoadError("sw")).toBeNull();
    await expect(mixer.play(["sw"], 0)).resolves.toBe(true);
  });

  it("retries a truncated response whose length does not match the header", async () => {
    let calls = 0;
    const fetchImpl = makeFetch(() => {
      calls += 1;
      if (calls === 1) {
        return Promise.resolve(
          new Response("short", {
            headers: { "Content-Length": "999" },
            status: 200,
          }),
        );
      }
      return Promise.resolve(audioResponse("sw"));
    });
    const { mixer } = makeMixer(fetchImpl);
    await mixer.ensureLoaded(["sw"]);
    expect(calls).toBe(2);
    expect(mixer.getBuffer("sw")).not.toBeNull();
  });

  it("notifies subscribers and clears the error when playback recovers a failed load", async () => {
    let calls = 0;
    const fetchImpl = makeFetch(() => {
      calls += 1;
      if (calls <= 3) {
        return Promise.resolve(new Response("missing", { status: 500 }));
      }
      return Promise.resolve(audioResponse("sw"));
    });
    const { mixer } = makeMixer(fetchImpl);
    const listener = vi.fn();
    const unsubscribe = mixer.subscribe(listener);
    await mixer.ensureLoaded(["sw"]);
    expect(mixer.getLoadError("sw")).toContain("Could not load audio");
    expect(mixer.getBuffer("sw")).toBeNull();
    await expect(mixer.play(["sw"], 0)).resolves.toBe(true);
    expect(mixer.getLoadError("sw")).toBeNull();
    expect(mixer.getBuffer("sw")).not.toBeNull();
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });

  it("ignores decode failures without blocking other tracks", async () => {
    class DecodeFailContext extends FakeAudioContext {
      override decodeAudioData = vi.fn(() => Promise.reject(new Error("decode failed")));
    }
    const fetchImpl = makeFetch();
    const mixer = new WorkspaceMixer({
      contextFactory: () => new DecodeFailContext() as unknown as AudioContext,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(mixer.play(["sw"], 0)).resolves.toBe(false);
  });
  it("starts added tracks at the current position and stops removed ones", async () => {
    const { mixer } = makeMixer();
    await mixer.play(["sw"], 0);
    const context = FakeAudioContext.instances[0];
    if (context) {
      context.currentTime = 1.2;
    }
    await mixer.syncTracks(["sw", "res"]);
    expect(context?.sources).toHaveLength(2);
    expect(context?.sources[0]?.started[0]).toEqual({ offset: 0, when: 0 });
    expect(context?.sources[1]?.started[0]).toEqual({ offset: 1.2, when: 1.2 });
    expect(context?.sources[0]?.stop).not.toHaveBeenCalled();

    await mixer.syncTracks(["res"]);
    expect(context?.sources[0]?.stop).toHaveBeenCalled();
    if (context) {
      context.currentTime = 2;
    }
    mixer.seek(2);
    expect(context?.sources.at(-1)?.started[0]).toEqual({ offset: 2, when: 2 });
  });

  it("loads added tracks without starting them while paused", async () => {
    const { mixer } = makeMixer();
    await mixer.syncTracks(["sw", "res"]);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0]?.sources).toHaveLength(0);
    await expect(mixer.play(["sw", "res"], 0)).resolves.toBe(true);
    expect(FakeAudioContext.instances[0]?.sources).toHaveLength(2);
  });
});
