import { describe, expect, it } from "vitest";
import type { ReviewCatalog, ReviewTrack } from "../api/review";
import {
  deriveTrackOverview,
  finalVersionMap,
  providerTrackUrl,
  SONY360RA_PAIRS,
} from "./workspace";

function track(overrides: Partial<ReviewTrack> = {}): ReviewTrack {
  return {
    album: "Album",
    artist: "Artist",
    audiost_project: "01. Artist - Track",
    cover: "cover.png",
    explicit: false,
    isrc: null,
    number: 1,
    title: "Track",
    versions: [],
    year: 2026,
    ...overrides,
  };
}

function catalog(overrides: Partial<ReviewCatalog> = {}): ReviewCatalog {
  return {
    audiost_project: "01. Artist - Track",
    inputs: [],
    outputs: [],
    ...overrides,
  };
}

describe("workspace helpers", () => {
  it("builds provider links for known providers and ignores unknown ones", () => {
    expect(providerTrackUrl("tidal", "1")).toBe("https://tidal.com/track/1");
    expect(providerTrackUrl("qobuz", "2")).toBe("https://play.qobuz.com/track/2");
    expect(providerTrackUrl("amazon", "B0")).toBe("https://music.amazon.com/tracks/B0");
    expect(providerTrackUrl("deezer", "3")).toBe("https://www.deezer.com/track/3");
    expect(providerTrackUrl("unknown", "4")).toBeNull();
    expect(providerTrackUrl("tidal", "  ")).toBeNull();
  });

  it("maps final versions by variant", () => {
    const map = finalVersionMap(
      track({
        versions: [
          { audio: "a.wav", label: "360RA MIX" },
          { audio: "b.wav", label: "INSTRUMENTAL" },
          { audio: "c.wav", label: "360RA MIX" },
          { audio: "d.wav", label: "OTHER" },
        ],
      }),
    );
    expect(map.get("360RA Mix")).toBe("a.wav");
    expect(map.get("Instrumental")).toBe("b.wav");
    expect(map.has("Vocals Only")).toBe(false);
  });

  it("derives overview cells from sources, catalogs and finals", () => {
    const missing = deriveTrackOverview(track(), null);
    expect(missing.sources.kind).toBe("missing");
    expect(missing.prepare.kind).toBe("todo");
    expect(missing.separate.kind).toBe("todo");
    expect(missing.profiles.kind).toBe("na");

    const ready = deriveTrackOverview(
      track({
        sources: {
          "360ra": { id: "B0", provider: "amazon" },
          studio: { id: "1", provider: "tidal" },
        },
        versions: [{ audio: "final.wav", label: "INSTRUMENTAL" }],
      }),
      catalog({
        inputs: [
          {
            area: "input",
            channels: 2,
            id: "i",
            name: "a.wav",
            relative_path: "_atmos_work/a.wav",
            size_bytes: 1,
          },
        ],
        outputs: [
          {
            area: "inference",
            channels: 2,
            id: "inf",
            name: "i.wav",
            relative_path: "BS/360ra/pairs/inferences/i.wav",
            size_bytes: 1,
          },
          {
            area: "postprocessed",
            channels: 2,
            id: "out",
            name: "o.wav",
            relative_path: "BS/360ra/more_vocals/postprocessed/o.wav",
            size_bytes: 1,
          },
        ],
      }),
    );
    expect(ready.sources.kind).toBe("done");
    expect(ready.prepare.kind).toBe("done");
    expect(ready.separate.kind).toBe("done");
    expect(ready.profiles.kind).toBe("done");
    expect(ready.review.label).toBe("1 / 4");
    expect(ready.publish.kind).toBe("info");
  });

  it("reports in-progress separation when only inference outputs exist", () => {
    const overview = deriveTrackOverview(
      track({ sources: { studio: { id: "1", provider: "tidal" } } }),
      catalog({
        inputs: [
          {
            area: "input",
            channels: 2,
            id: "i",
            name: "studio.flac",
            relative_path: "studio.flac",
            size_bytes: 1,
          },
        ],
        outputs: [
          {
            area: "inference",
            channels: 2,
            id: "inf",
            name: "i.wav",
            relative_path: "BS/studio/inferences/i.wav",
            size_bytes: 1,
          },
        ],
      }),
    );
    expect(overview.prepare.kind).toBe("todo");
    expect(overview.separate.kind).toBe("info");
    expect(overview.profiles.kind).toBe("na");
  });

  it("exposes the twelve 360RA pairs", () => {
    expect(SONY360RA_PAIRS).toHaveLength(12);
  });
});
