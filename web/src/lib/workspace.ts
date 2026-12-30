import type { ReviewCatalog, ReviewFile, ReviewTrack } from "../api/review";
import { REVIEW_VARIANTS, type ReviewVariant } from "./catalog";

export const SONY360RA_PAIRS = [
  "1-2",
  "3-4",
  "5-6",
  "7-8",
  "9-10",
  "11-12",
  "13-14",
  "15-16",
  "17-18",
  "19-20",
  "21-22",
  "23-24",
] as const;

export type SourceRoleKey = "studio" | "atmos" | "360ra";

export interface SourceRoleDefinition {
  key: SourceRoleKey;
  label: string;
  providers: readonly string[];
}

export const SOURCE_ROLES: readonly SourceRoleDefinition[] = [
  { key: "studio", label: "Studio", providers: ["tidal", "qobuz", "deezer", "amazon"] },
  { key: "atmos", label: "Dolby Atmos", providers: ["tidal", "amazon"] },
  { key: "360ra", label: "360RA", providers: ["amazon"] },
];

export function providerTrackUrl(provider: string, id: string): string | null {
  if (!id.trim()) {
    return null;
  }
  const encoded = encodeURIComponent(id.trim());
  switch (provider) {
    case "tidal":
      return `https://tidal.com/track/${encoded}`;
    case "qobuz":
      return `https://play.qobuz.com/track/${encoded}`;
    case "amazon":
      return `https://music.amazon.com/tracks/${encoded}`;
    case "deezer":
      return `https://www.deezer.com/track/${encoded}`;
    default:
      return null;
  }
}

export type PhaseStateKind = "done" | "todo" | "missing" | "na" | "info" | "warn";

export interface PhaseCell {
  kind: PhaseStateKind;
  label: string;
  title: string;
}

export interface TrackOverview {
  sources: PhaseCell;
  prepare: PhaseCell;
  separate: PhaseCell;
  profiles: PhaseCell;
  review: PhaseCell;
  publish: PhaseCell;
}

function fileStage(file: ReviewFile): string {
  const stage = file.artifact?.stage?.toLowerCase();
  if (stage) {
    return stage;
  }
  const path = file.relative_path.toLowerCase();
  if (path.includes("atmos") || path.includes("dolby")) {
    return "atmos";
  }
  if (path.includes("360ra")) {
    return "360ra";
  }
  return "studio";
}

function hasPreparedInputs(catalog: ReviewCatalog | null): boolean {
  if (!catalog) {
    return false;
  }
  return catalog.inputs.some((file) => {
    const path = file.relative_path.toLowerCase();
    const op = file.artifact?.op?.toLowerCase();
    return (
      path.startsWith("_atmos_work/") ||
      path.startsWith("_360ra_work/") ||
      op === "decode" ||
      op === "extract" ||
      op === "render"
    );
  });
}

function hasOutputs(catalog: ReviewCatalog | null, area: "postprocessed" | "inference"): boolean {
  return Boolean(catalog?.outputs.some((file) => file.area === area));
}

function hasSony360RAProfileOutputs(catalog: ReviewCatalog | null): boolean {
  return Boolean(
    catalog?.outputs.some(
      (file) =>
        file.area === "postprocessed" &&
        fileStage(file) === "360ra" &&
        file.relative_path.toLowerCase().includes("/360ra/"),
    ),
  );
}

export function finalVersionMap(track: ReviewTrack): Map<ReviewVariant, string> {
  const result = new Map<ReviewVariant, string>();
  for (const version of track.versions) {
    const label = version.label.trim().toUpperCase();
    for (const variant of REVIEW_VARIANTS) {
      if (label === variant.toUpperCase() && !result.has(variant)) {
        result.set(variant, version.audio);
      }
    }
  }
  return result;
}

export function deriveTrackOverview(
  track: ReviewTrack,
  catalog: ReviewCatalog | null,
): TrackOverview {
  const sources = track.sources ?? {};
  const hasStudio = Boolean(sources.studio?.id);
  const sourceSummary = Object.entries(sources)
    .filter(([, source]) => Boolean(source?.id))
    .map(([role, source]) => `${role}: ${source?.provider ?? ""} ${source?.id ?? ""}`)
    .join(" · ");
  const sourcesCell: PhaseCell = hasStudio
    ? { kind: "done", label: "✓ Done", title: sourceSummary || "Sources selected" }
    : { kind: "missing", label: "Missing", title: "No provider sources selected" };

  const prepared = hasPreparedInputs(catalog);
  const prepareCell: PhaseCell = !hasStudio
    ? { kind: "todo", label: "–", title: "Select sources first" }
    : prepared
      ? { kind: "done", label: "✓ Done", title: "Work files found in audiost input" }
      : { kind: "todo", label: "–", title: "No prepared work files found yet" };

  const separatePost = hasOutputs(catalog, "postprocessed");
  const separateInf = hasOutputs(catalog, "inference");
  const separateCell: PhaseCell = separatePost
    ? { kind: "done", label: "✓ Done", title: "Postprocessed outputs found" }
    : separateInf
      ? { kind: "info", label: "Running…", title: "Only inference files found" }
      : { kind: "todo", label: "–", title: "No separation outputs found" };

  const has360 = Boolean(sources["360ra"]?.id) || hasSony360RAProfileOutputs(catalog);
  const profilesCell: PhaseCell = !has360
    ? { kind: "na", label: "n/a", title: "No 360RA source" }
    : hasSony360RAProfileOutputs(catalog)
      ? { kind: "done", label: "✓ Done", title: "360RA profile outputs found" }
      : { kind: "todo", label: "–", title: "No 360RA profile outputs found" };

  const finals = finalVersionMap(track).size;
  const reviewCell: PhaseCell = {
    kind: finals > 0 ? "info" : "todo",
    label: `${finals.toString()} / ${REVIEW_VARIANTS.length.toString()}`,
    title: `${finals.toString()} of ${REVIEW_VARIANTS.length.toString()} variants have a final version`,
  };

  return {
    prepare: prepareCell,
    profiles: profilesCell,
    publish:
      finals > 0
        ? {
            kind: "info",
            label: `${finals.toString()} ready`,
            title: "Variants with a final version",
          }
        : { kind: "todo", label: "–", title: "No final versions yet" },
    review: reviewCell,
    separate: separateCell,
    sources: sourcesCell,
  };
}
