import type { ArtifactRecipe, ReviewCatalog, ReviewFile } from "../api/review";

export const REVIEW_VARIANTS = [
  "Instrumental",
  "Vocals Only",
  "Dolby Atmos Mix",
  "360RA Mix",
] as const;

export type ReviewVariant = (typeof REVIEW_VARIANTS)[number];

export const LIBRARY_STAGES = ["All", "Studio", "Atmos", "360RA"] as const;
export type LibraryStageFilter = (typeof LIBRARY_STAGES)[number];
export type LibraryStage = Exclude<LibraryStageFilter, "All">;

export interface ModelInfo {
  tag: string | null;
  color: string;
}

export interface LibraryItem {
  file: ReviewFile;
  id: string;
  stage: LibraryStage;
  label: string;
  sub: string;
  full: string;
  model: string | null;
  tag: string | null;
  color: string;
  playable: boolean;
}

export interface LibraryRow {
  id: string;
  label: string;
  sub: string;
  items: LibraryItem[];
}

export interface LibraryGroup {
  key: string;
  title: string;
  rows: LibraryRow[];
  models: string[];
  count: number;
}

export interface LibraryArea {
  key: string;
  title: "Postprocessed" | "Inference";
  groups: LibraryGroup[];
  count: number;
}

const STAGE_LABELS: Record<LibraryStage, string> = {
  "360RA": "360RA",
  Atmos: "Atmos",
  Studio: "Studio",
};

const INPUT_STAGE_ORDER: LibraryStage[] = ["Studio", "Atmos", "360RA"];

const DEFAULT_PATTERNS: Record<ReviewVariant, RegExp> = {
  "360RA Mix": /360ra_stereo_minus_more_vocals_primary/,
  "Dolby Atmos Mix": /dolby_stereo_minus_all_vocals/,
  Instrumental: /studio_instrumental_mix/,
  "Vocals Only": /studio_vocals_mix/,
};

const DEFAULT_WORKSPACE_NAMES: Record<ReviewVariant, string> = {
  "360RA Mix": "360RA mix",
  "Dolby Atmos Mix": "Atmos minus vocals",
  Instrumental: "Studio instrumentals",
  "Vocals Only": "Studio vocals",
};

function recipeOf(file: ReviewFile): ArtifactRecipe | null {
  return file.artifact?.recipe ?? null;
}

function nice(value: string): string {
  return value.replace(/^360ra/, "360RA").replace(/_/g, " ");
}

function capitalize(value: string): string {
  return value.length === 0 ? value : `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}

function baseName(path: string): string {
  return path.split("/").pop() ?? path;
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, "en", { numeric: true });
}

export function modelInfo(file: ReviewFile): ModelInfo {
  if (file.virtual) {
    return { color: "var(--track-result)", tag: null };
  }
  if (file.area === "input") {
    return { color: "var(--track-input)", tag: null };
  }
  const model = file.artifact?.model ?? file.relative_path;
  if (model.includes("SW-Fixed")) {
    return { color: "var(--track-model-primary)", tag: "SW" };
  }
  if (model.includes("Resurrection")) {
    return { color: "var(--track-model-secondary)", tag: "Res" };
  }
  return { color: "var(--color-accent)", tag: null };
}

export function libraryStage(file: ReviewFile): LibraryStage {
  const stage = file.artifact?.stage?.toLowerCase();
  if (stage === "studio") {
    return "Studio";
  }
  if (stage === "atmos") {
    return "Atmos";
  }
  if (stage === "360ra") {
    return "360RA";
  }
  const path = file.relative_path.toLowerCase();
  if (path.includes("atmos") || path.includes("dolby")) {
    return "Atmos";
  }
  if (path.includes("360ra")) {
    return "360RA";
  }
  return "Studio";
}

function inputStage(file: ReviewFile): LibraryStage {
  const stage = file.artifact?.stage?.toLowerCase();
  if (stage === "atmos") {
    return "Atmos";
  }
  if (stage === "360ra") {
    return "360RA";
  }
  if (stage === "studio") {
    return "Studio";
  }
  const path = file.relative_path.toLowerCase();
  if (path.startsWith("_atmos_work/") || path.startsWith("dolby")) {
    return "Atmos";
  }
  if (path.startsWith("_360ra_work/") || path.startsWith("360ra")) {
    return "360RA";
  }
  return "Studio";
}

function inputItem(file: ReviewFile): LibraryItem {
  const stage = inputStage(file);
  const artifact = file.artifact;
  const channels = artifact?.channels ?? [];
  const count = artifact?.channel_count ?? channels.length;
  const label = file.name.replace(/\.(wav|flac|m4a|mp4)$/i, "");
  let sub = "";
  let playable = true;

  if (stage === "Studio" && file.relative_path === "studio.flac") {
    sub = "original source";
  } else if (artifact?.op === "source") {
    sub = stage === "Studio" ? "original source" : "original source, not playable here";
    playable = stage === "Studio";
  } else if (artifact?.op === "decode") {
    sub = `${count.toString()} channels, decoded`;
  } else if (artifact?.op === "extract") {
    sub = `channels ${channels.join(" + ")}`;
  } else if (artifact?.op === "render") {
    sub = `${count.toString()} channels rendered to stereo`;
  }

  return {
    color: "var(--color-text)",
    file,
    full: file.name,
    id: file.id,
    label,
    model: null,
    playable,
    stage,
    sub,
    tag: null,
  };
}

interface OutputDescriptor {
  item: LibraryItem;
  groupTitle: string;
}

function outputDescriptor(file: ReviewFile): OutputDescriptor {
  const recipe = recipeOf(file);
  const stage = libraryStage(file);
  const stageLabel = STAGE_LABELS[stage];
  const info = modelInfo(file);
  const model = file.artifact?.model ?? null;
  const tag = info.tag ?? model ?? "?";
  const baseItem: LibraryItem = {
    color: model === null && file.area !== "input" ? "var(--color-text)" : info.color,
    file,
    full: file.name,
    id: file.id,
    label: file.name,
    model,
    playable: true,
    stage,
    sub: "",
    tag: info.tag,
  };

  if (recipe?.op === "subtract") {
    const term = recipe.terms?.[0];
    const base = recipe.base?.source ?? "unknown";
    const row = [
      term?.profile !== undefined ? nice(term.profile) : "",
      term?.set ?? "",
      term?.variant !== undefined ? nice(term.variant) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const rowLabel = row || "all vocals";
    const sub =
      term?.pairs !== undefined && term.pairs.length > 0 ? `pairs ${term.pairs.join(", ")}` : "";
    return {
      groupTitle: `${capitalize(nice(base))} − vocals of…`,
      item: {
        ...baseItem,
        full: `${capitalize(nice(base))} − [${tag} vocals · ${rowLabel}]`,
        label: rowLabel,
        sub,
      },
    };
  }

  if (recipe?.op === "mix") {
    const stem = recipe.stem ?? "mix";
    return {
      groupTitle: `${stageLabel} mixes`,
      item: {
        ...baseItem,
        full: `${tag} · ${stageLabel} ${stem} mix`,
        label: capitalize(stem),
        sub: recipe.scope === undefined ? "" : nice(recipe.scope),
      },
    };
  }

  if (recipe?.op === "inference") {
    const input = recipe.input;
    const channels = input?.channels ?? [];
    const from = channels.length
      ? `pair ${channels.join("-")}`
      : nice(input?.variant ?? input?.name ?? input?.source ?? input?.kind ?? "");
    const stem = recipe.stem ?? "stem";
    return {
      groupTitle: `${stageLabel} ← ${from}`,
      item: {
        ...baseItem,
        full: `${tag} ${stem} ← ${stageLabel} ${from}`,
        label: capitalize(stem),
        sub: "",
      },
    };
  }

  if (recipe?.op !== undefined) {
    return {
      groupTitle: `${stageLabel} · ${nice(recipe.op)}`,
      item: { ...baseItem, full: file.name },
    };
  }

  return {
    groupTitle: "Unclassified",
    item: { ...baseItem, full: file.name, model: null, tag: null },
  };
}

export function trackDisplayLabel(file: ReviewFile): string {
  if (file.virtual) {
    return `Virtual: ${file.virtual.name}`;
  }
  if (file.channel) {
    return `Ch ${file.channel.channel.toString()}`;
  }
  if (file.area === "input") {
    return inputItem(file).label;
  }
  const item = outputDescriptor(file).item;
  return item.tag ? `${item.tag} · ${item.label}` : item.label;
}

function inputSearchText(file: ReviewFile): string {
  const item = inputItem(file);
  return [item.full, item.stage, item.label, file.relative_path, item.sub].join(" ").toLowerCase();
}

function outputSearchText(file: ReviewFile): string {
  const descriptor = outputDescriptor(file);
  return [
    descriptor.item.full,
    descriptor.groupTitle,
    descriptor.item.label,
    file.relative_path,
    descriptor.item.sub,
    file.artifact?.model ?? "",
  ]
    .join(" ")
    .toLowerCase();
}

function librarySearchText(file: ReviewFile): string {
  return file.area === "input" ? inputSearchText(file) : outputSearchText(file);
}

export function buildInputGroups(files: ReviewFile[]): LibraryGroup[] {
  const byStage = new Map<LibraryStage, LibraryItem[]>();
  for (const file of files) {
    const item = inputItem(file);
    const items = byStage.get(item.stage) ?? [];
    items.push(item);
    byStage.set(item.stage, items);
  }
  return INPUT_STAGE_ORDER.filter((stage) => byStage.has(stage)).map((stage) => {
    const items = [...(byStage.get(stage) ?? [])].sort((left, right) =>
      compareText(left.label, right.label),
    );
    const rows: LibraryRow[] = items.map((item) => ({
      id: item.id,
      items: [item],
      label: item.label,
      sub: item.sub,
    }));
    return {
      count: rows.length,
      key: `Inputs/${stage}`,
      models: [],
      rows,
      title: STAGE_LABELS[stage],
    };
  });
}

function buildGroup(key: string, title: string, descriptors: OutputDescriptor[]): LibraryGroup {
  const byRow = new Map<string, LibraryItem[]>();
  for (const descriptor of descriptors) {
    const item = descriptor.item;
    const rowItems = byRow.get(item.label) ?? [];
    rowItems.push(item);
    byRow.set(item.label, rowItems);
  }
  const rows: LibraryRow[] = [...byRow.entries()].map(([label, items]) => ({
    id: `${key}-${label}`,
    items,
    label,
    sub: items[0]?.sub ?? "",
  }));
  const models = [
    ...new Set(
      descriptors
        .map((descriptor) => descriptor.item.model)
        .filter((model): model is string => model !== null),
    ),
  ];
  return {
    count: descriptors.length,
    key,
    models,
    rows,
    title,
  };
}

function buildOutputArea(title: "Postprocessed" | "Inference", files: ReviewFile[]): LibraryArea {
  const byGroup = new Map<string, OutputDescriptor[]>();
  for (const file of files) {
    const descriptor = outputDescriptor(file);
    const list = byGroup.get(descriptor.groupTitle) ?? [];
    list.push(descriptor);
    byGroup.set(descriptor.groupTitle, list);
  }
  const groups = [...byGroup.entries()]
    .sort(([left], [right]) => compareText(left, right))
    .map(([groupTitle, descriptors]) =>
      buildGroup(
        `Outputs/${title}/${groupTitle}`,
        groupTitle,
        descriptors.sort((left, right) => {
          const leftModel = left.item.model ?? "ZZ";
          const rightModel = right.item.model ?? "ZZ";
          if (leftModel !== rightModel) {
            return leftModel === "SW-Fixed" || leftModel.includes("SW-Fixed") ? -1 : 1;
          }
          return compareText(left.item.file.relative_path, right.item.file.relative_path);
        }),
      ),
    );
  return {
    count: files.length,
    groups,
    key: `Outputs/${title}`,
    title,
  };
}

export function buildOutputAreas(files: ReviewFile[]): LibraryArea[] {
  const areas: { area: "postprocessed" | "inference"; title: "Postprocessed" | "Inference" }[] = [
    { area: "postprocessed", title: "Postprocessed" },
    { area: "inference", title: "Inference" },
  ];
  return areas
    .map(({ area, title }) =>
      buildOutputArea(
        title,
        files.filter((file) => file.area === area),
      ),
    )
    .filter((area) => area.count > 0);
}

export function filterCatalog(catalog: ReviewCatalog, query: string): ReviewCatalog {
  const words = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return catalog;
  }
  const matches = (file: ReviewFile): boolean => {
    const haystack = librarySearchText(file);
    return words.every((word) => haystack.includes(word));
  };
  return {
    inputs: catalog.inputs.filter(matches),
    outputs: catalog.outputs.filter(matches),
    project: catalog.project,
  };
}

export function defaultWorkspaceName(variant: ReviewVariant): string {
  return DEFAULT_WORKSPACE_NAMES[variant];
}

export function defaultWorkspaceFiles(
  catalog: ReviewCatalog,
  variant: ReviewVariant,
): ReviewFile[] {
  const pattern = DEFAULT_PATTERNS[variant];
  return catalog.outputs
    .filter((file) => file.area === "postprocessed" && pattern.test(file.name))
    .sort((left, right) => {
      const leftModel = modelInfo(left).tag ?? "ZZ";
      const rightModel = modelInfo(right).tag ?? "ZZ";
      if (leftModel !== rightModel) {
        return leftModel === "SW"
          ? -1
          : rightModel === "SW"
            ? 1
            : leftModel.localeCompare(rightModel);
      }
      return left.relative_path.localeCompare(right.relative_path);
    });
}

export function stageFilterMatches(file: ReviewFile, stage: LibraryStageFilter): boolean {
  if (stage === "All") {
    return true;
  }
  return (file.area === "input" ? inputStage(file) : libraryStage(file)) === stage;
}

export function baseFileName(file: ReviewFile): string {
  return baseName(file.relative_path);
}
