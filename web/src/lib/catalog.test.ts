import { describe, expect, it } from "vitest";
import type { ReviewArtifact, ReviewCatalog, ReviewFile } from "../api/review";
import {
  buildInputGroups,
  buildOutputAreas,
  defaultLayoutFiles,
  defaultLayoutName,
  filterCatalog,
  libraryStage,
  modelInfo,
  stageFilterMatches,
  trackDisplayLabel,
} from "./catalog";

function file(
  overrides: Partial<ReviewFile> & Pick<ReviewFile, "id" | "relative_path">,
): ReviewFile {
  return {
    area: "postprocessed",
    channels: null,
    name: overrides.relative_path?.split("/").pop() ?? "file.wav",
    size_bytes: 10,
    ...overrides,
  };
}

function artifact(overrides: Partial<ReviewArtifact>): ReviewArtifact {
  return {
    channel_count: null,
    channels: [],
    model: null,
    op: null,
    recipe: null,
    source: null,
    stage: null,
    ...overrides,
  };
}

const subtract = (id: string, model: string, profile: string, set: string, pairs: string[]) =>
  file({
    artifact: artifact({
      model,
      recipe: {
        base: { source: "360ra_stereo" },
        op: "subtract",
        terms: [
          {
            model,
            pairs,
            profile,
            role: "vocals",
            set,
            stage: "360ra",
          },
        ],
      },
      stage: "360ra",
    }),
    id,
    relative_path: `${model}/360ra/${profile}/postprocessed/${id}.wav`,
  });

describe("library catalog", () => {
  it("builds input groups with mockup descriptions and playability", () => {
    const inputs = [
      file({
        area: "input",
        artifact: artifact({ op: "source", stage: "studio" }),
        id: "studio",
        relative_path: "studio.flac",
      }),
      file({
        area: "input",
        artifact: artifact({ op: "source", stage: "atmos" }),
        id: "dolby",
        relative_path: "dolby.m4a",
      }),
      file({
        area: "input",
        artifact: artifact({ channel_count: 16, op: "decode", stage: "atmos" }),
        id: "channels",
        relative_path: "_atmos_work/dolby_channel.wav",
      }),
      file({
        area: "input",
        artifact: artifact({
          channels: ["front_left", "front_right"],
          op: "render",
          stage: "atmos",
        }),
        id: "front",
        relative_path: "_atmos_work/dolby_front_sides_only.wav",
      }),
      file({
        area: "input",
        artifact: artifact({ channels: ["11", "12"], op: "extract", stage: "360ra" }),
        id: "pair",
        relative_path: "_360ra_work/360ra_pair_11-12.wav",
      }),
      file({
        area: "input",
        artifact: artifact({ op: "source", stage: "360ra" }),
        id: "ra",
        relative_path: "360ra.mp4",
      }),
      file({ area: "input", id: "legacy", relative_path: "other.wav" }),
    ];

    const groups = buildInputGroups(inputs);
    expect(groups.map((group) => group.title)).toEqual(["Studio", "Atmos", "360RA"]);
    const studio = groups[0]?.rows.find((row) => row.label === "studio");
    expect(studio?.label).toBe("studio");
    expect(studio?.sub).toBe("original source");
    expect(studio?.items[0]?.playable).toBe(true);
    const atmosRows = groups[1]?.rows ?? [];
    expect(atmosRows.map((row) => [row.label, row.sub])).toEqual([
      ["dolby", "original source, not playable here"],
      ["dolby_channel", "16 channels, decoded"],
      ["dolby_front_sides_only", "2 channels rendered to stereo"],
    ]);
    expect(atmosRows[0]?.items[0]?.playable).toBe(false);
    const raRows = groups[2]?.rows ?? [];
    expect(raRows.map((row) => [row.label, row.sub])).toEqual([
      ["360ra", "original source, not playable here"],
      ["360ra_pair_11-12", "channels 11 + 12"],
    ]);
    expect(groups[2]?.rows[1]?.items[0]?.playable).toBe(true);
  });

  it("groups outputs by formula, aligns model columns and builds details", () => {
    const outputs = [
      subtract("sw-primary", "BS-Rofo-SW-Fixed", "more_vocals", "primary", ["7-8", "11-12"]),
      subtract("res-primary", "BS-Roformer-Resurrection", "more_vocals", "primary", [
        "7-8",
        "11-12",
      ]),
      subtract("sw-rest", "BS-Rofo-SW-Fixed", "more_vocals", "rest", ["1-2", "3-4"]),
      file({
        artifact: artifact({
          model: "BS-Rofo-SW-Fixed",
          recipe: {
            base: { source: "dolby_stereo" },
            op: "subtract",
            terms: [{ model: "BS-Rofo-SW-Fixed", role: "vocals", stage: "atmos" }],
          },
          stage: "atmos",
        }),
        id: "atmos",
        relative_path: "BS-Rofo-SW-Fixed/atmos/postprocessed/atmos.wav",
      }),
      file({
        artifact: artifact({
          model: "BS-Rofo-SW-Fixed",
          recipe: { op: "mix", scope: "all_variants", stage: "atmos", stem: "instrumental" },
          stage: "atmos",
        }),
        id: "mix",
        relative_path: "BS-Rofo-SW-Fixed/atmos/postprocessed/mix.wav",
      }),
      file({
        area: "inference",
        artifact: artifact({
          model: "BS-Rofo-SW-Fixed",
          recipe: {
            input: { channels: ["11", "12"], kind: "pair" },
            op: "inference",
            stage: "360ra",
            stem: "vocals",
          },
          stage: "360ra",
        }),
        id: "voc",
        relative_path: "BS-Rofo-SW-Fixed/360ra/pairs/inferences/11-12/voc.wav",
      }),
      file({
        area: "inference",
        artifact: artifact({
          model: "BS-Roformer-Resurrection",
          recipe: {
            input: { kind: "source", name: "studio" },
            op: "inference",
            stage: "studio",
            stem: "drums",
          },
          stage: "studio",
        }),
        id: "drums",
        relative_path: "BS-Roformer-Resurrection/studio/inferences/drums.wav",
      }),
      file({
        area: "inference",
        artifact: artifact({
          model: "BS-Rofo-SW-Fixed",
          recipe: {
            input: { kind: "variant", variant: "front_sides_only" },
            op: "inference",
            stage: "atmos",
            stem: "bass",
          },
          stage: "atmos",
        }),
        id: "bass",
        relative_path: "BS-Rofo-SW-Fixed/atmos/inferences/front_sides_only/bass.wav",
      }),
      file({
        artifact: artifact({ model: "BS-Rofo-SW-Fixed", recipe: { op: "other" }, stage: "studio" }),
        id: "other",
        relative_path: "BS-Rofo-SW-Fixed/studio/postprocessed/other.wav",
      }),
      file({ id: "legacy", relative_path: "Legacy/studio/postprocessed/legacy.wav" }),
    ];

    const areas = buildOutputAreas(outputs);
    expect(areas.map((area) => [area.title, area.count])).toEqual([
      ["Postprocessed", 7],
      ["Inference", 3],
    ]);
    const post = areas[0]?.groups ?? [];
    expect(post.map((group) => group.title)).toEqual([
      "360RA stereo − vocals of…",
      "Atmos mixes",
      "Dolby stereo − vocals of…",
      "Studio · other",
      "Unclassified",
    ]);
    const subtractGroup = post[0];
    expect(subtractGroup?.models).toEqual(["BS-Rofo-SW-Fixed", "BS-Roformer-Resurrection"]);
    expect(subtractGroup?.rows.map((row) => [row.label, row.sub])).toEqual([
      ["more vocals · primary", "pairs 7-8, 11-12"],
      ["more vocals · rest", "pairs 1-2, 3-4"],
    ]);
    const sw = subtractGroup?.rows[0]?.items.find((item) => item.model === "BS-Rofo-SW-Fixed");
    expect(sw?.full).toBe("360RA stereo − [SW vocals · more vocals · primary]");
    expect(sw?.sub).toBe("pairs 7-8, 11-12");
    expect(post[1]?.rows[0]?.label).toBe("Instrumental");
    expect(post[1]?.rows[0]?.sub).toBe("all variants");
    const inference = areas[1]?.groups ?? [];
    expect(inference.map((group) => group.title)).toEqual([
      "360RA ← pair 11-12",
      "Atmos ← front sides only",
      "Studio ← studio",
    ]);
    expect(inference[0]?.rows[0]?.label).toBe("Vocals");
    expect(inference[1]?.rows[0]?.label).toBe("Bass");
    expect(inference[2]?.rows[0]?.label).toBe("Drums");
    expect(inference[2]?.models).toEqual(["BS-Roformer-Resurrection"]);
  });

  it("derives track row labels from the library descriptor", () => {
    const mix = file({
      artifact: artifact({
        model: "BS-Rofo-SW-Fixed",
        recipe: { op: "mix", scope: "all_variants", stage: "studio", stem: "instrumental" },
        stage: "studio",
      }),
      id: "mix",
      relative_path: "BS-Rofo-SW-Fixed/studio/postprocessed/studio_instrumental_mix.wav",
    });
    expect(trackDisplayLabel(mix)).toBe("SW · Instrumental");
    expect(
      trackDisplayLabel(
        subtract("sw-primary", "BS-Rofo-SW-Fixed", "more_vocals", "primary", ["7-8"]),
      ),
    ).toBe("SW · more vocals · primary");
    expect(
      trackDisplayLabel(file({ area: "input", id: "studio", relative_path: "studio.flac" })),
    ).toBe("studio");
    expect(
      trackDisplayLabel(file({ id: "legacy", relative_path: "Legacy/studio/legacy.wav" })),
    ).toBe("legacy.wav");
  });

  it("handles fallback output descriptors without a model", () => {
    const areas = buildOutputAreas([
      file({ id: "legacy", relative_path: "Legacy/studio/postprocessed/legacy.wav" }),
    ]);
    expect(areas[0]?.groups[0]?.title).toBe("Unclassified");
    expect(areas[0]?.groups[0]?.rows[0]?.items[0]?.model).toBeNull();
    expect(areas[0]?.groups[0]?.models).toEqual([]);
  });

  it("filters with every word over the derived formula text", () => {
    const catalog: ReviewCatalog = {
      audiost_project: "demo",
      inputs: [
        file({
          area: "input",
          artifact: artifact({ channels: ["3", "4"], op: "extract", stage: "360ra" }),
          id: "pair",
          relative_path: "_360ra_work/360ra_pair_3-4.wav",
        }),
        file({
          area: "input",
          artifact: artifact({ op: "source", stage: "atmos" }),
          id: "dolby",
          relative_path: "dolby.m4a",
        }),
      ],
      outputs: [
        subtract("sw", "BS-Rofo-SW-Fixed", "more_vocals", "rest", ["1-2", "3-4"]),
        file({
          area: "inference",
          artifact: artifact({
            model: "BS-Rofo-SW-Fixed",
            recipe: {
              input: { kind: "source", name: "studio" },
              op: "inference",
              stage: "studio",
              stem: "drums",
            },
            stage: "studio",
          }),
          id: "drums",
          relative_path: "BS-Rofo-SW-Fixed/studio/inferences/drums.wav",
        }),
      ],
    };

    expect(filterCatalog(catalog, "more_vocals rest").outputs.map((item) => item.id)).toEqual([
      "sw",
    ]);
    expect(filterCatalog(catalog, "vocals of").outputs.map((item) => item.id)).toEqual(["sw"]);
    expect(filterCatalog(catalog, "pair 3-4").inputs.map((item) => item.id)).toEqual(["pair"]);
    expect(filterCatalog(catalog, "drums").outputs.map((item) => item.id)).toEqual(["drums"]);
    expect(filterCatalog(catalog, "atmos").inputs.map((item) => item.id)).toEqual(["dolby"]);
    expect(filterCatalog(catalog, "missing")).toEqual({
      audiost_project: "demo",
      inputs: [],
      outputs: [],
    });
    expect(filterCatalog(catalog, "   ")).toBe(catalog);
  });

  it("exposes stage matching, model info and default layouts", () => {
    const studio = file({ area: "input", id: "s", relative_path: "studio.flac" });
    const atmos = file({ area: "input", id: "a", relative_path: "dolby.m4a" });
    const ra = file({ area: "input", id: "r", relative_path: "360ra.mp4" });
    expect(libraryStage(studio)).toBe("Studio");
    expect(libraryStage(atmos)).toBe("Atmos");
    expect(libraryStage(ra)).toBe("360RA");
    expect(stageFilterMatches(ra, "All")).toBe(true);
    expect(stageFilterMatches(ra, "360RA")).toBe(true);
    expect(stageFilterMatches(ra, "Atmos")).toBe(false);

    expect(modelInfo(studio)).toEqual({ color: "var(--track-input)", tag: null });
    expect(
      modelInfo(
        file({
          id: "2",
          relative_path: "BS-Rofo-SW-Fixed/studio/postprocessed/studio_instrumental_mix.wav",
        }),
      ),
    ).toEqual({ color: "var(--track-model-primary)", tag: "SW" });
    expect(
      modelInfo(
        file({
          id: "3",
          relative_path:
            "BS-Roformer-Resurrection/studio/postprocessed/studio_instrumental_mix.wav",
        }),
      ),
    ).toEqual({ color: "var(--track-model-secondary)", tag: "Res" });
    expect(modelInfo(file({ id: "4", relative_path: "Other/postprocessed/x.wav" }))).toEqual({
      color: "var(--color-accent)",
      tag: null,
    });

    const catalog: ReviewCatalog = {
      audiost_project: "demo",
      inputs: [],
      outputs: [
        file({
          id: "5",
          name: "dolby_stereo_minus_all_vocals.wav",
          relative_path: "BS-Rofo-SW-Fixed/atmos/postprocessed/dolby_stereo_minus_all_vocals.wav",
        }),
        file({
          id: "6",
          name: "studio_instrumental_mix_Res.wav",
          relative_path:
            "BS-Roformer-Resurrection/studio/postprocessed/studio_instrumental_mix_Res.wav",
        }),
        file({
          id: "7",
          name: "studio_vocals_mix_SW.wav",
          relative_path: "BS-Rofo-SW-Fixed/studio/postprocessed/studio_vocals_mix_SW.wav",
        }),
        file({
          id: "8",
          name: "360ra_stereo_minus_more_vocals_primary_x.wav",
          relative_path:
            "BS-Rofo-SW-Fixed/360ra/postprocessed/360ra_stereo_minus_more_vocals_primary_x.wav",
        }),
      ],
    };
    expect(defaultLayoutName("Vocals Only")).toBe("Studio vocals");
    expect(defaultLayoutFiles(catalog, "Instrumental").map((item) => item.id)).toEqual(["6"]);
    expect(defaultLayoutFiles(catalog, "Dolby Atmos Mix").map((item) => item.id)).toEqual(["5"]);
    expect(defaultLayoutFiles(catalog, "360RA Mix").map((item) => item.id)).toEqual(["8"]);
    expect(defaultLayoutFiles(catalog, "Vocals Only").map((item) => item.id)).toEqual(["7"]);
  });
});
