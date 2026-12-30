import type { ReviewVariant } from "./catalog";

export const VARIANT_SLUGS: Record<ReviewVariant, string> = {
  "360RA Mix": "360ra-mix",
  "Dolby Atmos Mix": "dolby-atmos-mix",
  Instrumental: "instrumental",
  "Vocals Only": "vocals-only",
};

const VARIANTS_BY_SLUG: Record<string, ReviewVariant> = {
  "360ra-mix": "360RA Mix",
  "dolby-atmos-mix": "Dolby Atmos Mix",
  instrumental: "Instrumental",
  "vocals-only": "Vocals Only",
};

export function variantSlug(variant: ReviewVariant): string {
  return VARIANT_SLUGS[variant];
}

export function parseVariantSlug(value: string | undefined): ReviewVariant | null {
  if (!value) {
    return null;
  }
  return VARIANTS_BY_SLUG[value.toLowerCase()] ?? null;
}

export function parseTrackNumber(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) {
    return null;
  }
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function layoutNameSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "layout";
}

export function layoutRouteSlugs(layouts: readonly { name: string }[]): string[] {
  const counts = new Map<string, number>();
  return layouts.map((layout) => {
    const base = layoutNameSlug(layout.name);
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    return count === 1 ? base : `${base}-${count.toString()}`;
  });
}

export function resolveLayoutIndex(
  layouts: readonly { name: string }[],
  routeValue: string | undefined,
): number {
  if (!routeValue) {
    return 0;
  }
  const index = layoutRouteSlugs(layouts).indexOf(routeValue);
  return Math.max(index, 0);
}

function encodedWorkspace(workspaceSlug: string): string {
  return `/workspaces/${encodeURIComponent(workspaceSlug)}`;
}

export function workspacePath(workspaceSlug: string): string {
  return encodedWorkspace(workspaceSlug);
}

export type WorkspacePhase = "sources" | "profiles" | "publish";

export function workspacePhasePath(
  workspaceSlug: string,
  phase: WorkspacePhase,
  trackNumber?: number,
): string {
  const base = `${encodedWorkspace(workspaceSlug)}/${phase}`;
  return trackNumber === undefined ? base : `${base}?track=${trackNumber.toString()}`;
}

export function reviewPath(
  workspaceSlug: string,
  trackNumber: number,
  variant: ReviewVariant,
): string {
  return `${encodedWorkspace(workspaceSlug)}/tracks/${trackNumber.toString()}/${VARIANT_SLUGS[variant]}`;
}

export function layoutPath(
  workspaceSlug: string,
  trackNumber: number,
  variant: ReviewVariant,
  layoutSlug: string,
): string {
  return `${reviewPath(workspaceSlug, trackNumber, variant)}/${layoutSlug}`;
}
