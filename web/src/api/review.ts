export type ReviewArea = "input" | "postprocessed" | "inference";

export interface ArtifactTerm {
  role?: string;
  model?: string;
  stage?: string;
  profile?: string;
  set?: string;
  variant?: string;
  pairs?: string[];
}

export interface ArtifactInput {
  kind?: string;
  name?: string;
  source?: string;
  variant?: string;
  channels?: string[];
}

export interface ArtifactRecipe {
  op?: string;
  stem?: string;
  scope?: string;
  base?: { source?: string };
  terms?: ArtifactTerm[];
  input?: ArtifactInput;
  model?: string;
  stage?: string;
}

export interface ReviewArtifact {
  stage: string | null;
  op: string | null;
  source: string | null;
  channels: string[];
  channel_count: number | null;
  model: string | null;
  recipe: ArtifactRecipe | null;
}

export interface ReviewChannelRef {
  channel: number;
  channelCount: number;
  sourceFileId: string;
  sourceName: string;
}

export interface ReviewVirtual {
  add: string[];
  formulaId: string;
  name: string;
  subtract: string[];
}

export interface ReviewFile {
  id: string;
  name: string;
  relative_path: string;
  area: ReviewArea;
  size_bytes: number;
  channels: number | null;
  channel?: ReviewChannelRef | null;
  artifact?: ReviewArtifact | null;
  virtual?: ReviewVirtual | null;
}

export interface SubtractionResult {
  audio_url: string;
  channels: number;
  duration_seconds: number;
  id: string;
  sample_rate: number;
}

export interface ReviewCatalog {
  audiost_project: string;
  inputs: ReviewFile[];
  outputs: ReviewFile[];
}

export interface ReviewComment {
  id: string;
  time_seconds: number | null;
  text: string;
  track: string | null;
}

export interface ReviewMixState {
  mute: boolean;
  solo: boolean;
  gain: number;
  balance: number;
}

export interface ReviewLayoutRow extends ReviewMixState {
  file_id: string;
}

export interface ReviewLayout {
  id: string;
  name: string;
  rows: ReviewLayoutRow[];
}

export interface ReviewVariantState {
  comments: ReviewComment[];
  layouts?: ReviewLayout[];
}

export interface ReviewTrackState {
  variants: Record<string, ReviewVariantState>;
}

export interface ReviewState {
  version: number;
  tracks: Record<string, ReviewTrackState>;
}

export interface WorkspaceSummary {
  slug: string;
  name: string;
  track_count: number;
}

export interface TrackVersion {
  label: string;
  audio: string;
}

export type TrackSourceRole = "studio" | "atmos" | "360ra";

export interface TrackSource {
  provider: string;
  id: string;
}

export type TrackSources = Partial<Record<TrackSourceRole, TrackSource>>;

export interface Sony360RAProfile {
  name: string;
  primary: string[];
  rest: string[];
}

export interface Sony360RAProfileInput {
  name: string;
  primary: string[];
}

export interface ReviewTrack {
  number: number;
  title: string;
  artist: string;
  album: string;
  year: number;
  cover: string;
  audiost_project: string;
  sources?: TrackSources;
  versions: TrackVersion[];
}

export interface ReviewWorkspace {
  slug: string;
  name: string;
  tracks: ReviewTrack[];
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status}): ${path}`);
  }
  return (await response.json()) as T;
}

export function fetchWorkspaces(): Promise<WorkspaceSummary[]> {
  return getJson<WorkspaceSummary[]>("/api/workspaces");
}

export function fetchWorkspace(slug: string): Promise<ReviewWorkspace> {
  return getJson<ReviewWorkspace>(`/api/workspaces/${encodeURIComponent(slug)}`);
}

export async function errorDetail(response: Response, fallback: string): Promise<string> {
  try {
    const payload: unknown = await response.json();
    if (typeof payload === "object" && payload !== null && "detail" in payload) {
      if (typeof payload.detail === "string") {
        return payload.detail;
      }
    }
  } catch {
    // The error body was not JSON.
  }
  return `${fallback} (${response.status.toString()})`;
}

export async function createWorkspace(name: string): Promise<ReviewWorkspace> {
  const response = await fetch("/api/workspaces", {
    body: JSON.stringify({ name }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(await errorDetail(response, "Could not create workspace"));
  }
  return (await response.json()) as ReviewWorkspace;
}

export async function saveTrackSources(
  workspaceSlug: string,
  trackNumber: number,
  sources: TrackSources,
): Promise<ReviewWorkspace> {
  const response = await fetch(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/tracks/${trackNumber.toString()}/sources`,
    {
      body: JSON.stringify(sources),
      headers: { "Content-Type": "application/json" },
      method: "PUT",
    },
  );
  if (!response.ok) {
    throw new Error(await errorDetail(response, "Could not save sources"));
  }
  return (await response.json()) as ReviewWorkspace;
}

export async function fetchSony360RAProfiles(
  workspaceSlug: string,
  trackNumber: number,
): Promise<Sony360RAProfile[]> {
  const payload = await getJson<{ profiles: Sony360RAProfile[] }>(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/tracks/${trackNumber.toString()}/profiles`,
  );
  return payload.profiles;
}

export async function saveSony360RAProfiles(
  workspaceSlug: string,
  trackNumber: number,
  profiles: Sony360RAProfileInput[],
): Promise<Sony360RAProfile[]> {
  const response = await fetch(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/tracks/${trackNumber.toString()}/profiles`,
    {
      body: JSON.stringify({ profiles }),
      headers: { "Content-Type": "application/json" },
      method: "PUT",
    },
  );
  if (!response.ok) {
    throw new Error(await errorDetail(response, "Could not save profiles"));
  }
  const payload = (await response.json()) as { profiles: Sony360RAProfile[] };
  return payload.profiles;
}

export function fetchCatalog(audiostProject: string): Promise<ReviewCatalog> {
  return getJson<ReviewCatalog>(
    `/api/audiost-projects/${encodeURIComponent(audiostProject)}/catalog`,
  );
}

export function fetchReview(workspaceSlug: string): Promise<ReviewState> {
  return getJson<ReviewState>(`/api/workspaces/${encodeURIComponent(workspaceSlug)}/review`);
}

export async function saveReview(workspaceSlug: string, state: ReviewState): Promise<ReviewState> {
  const response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceSlug)}/review`, {
    body: JSON.stringify(state),
    headers: { "Content-Type": "application/json" },
    method: "PUT",
  });
  if (!response.ok) {
    throw new Error(`Request failed (${response.status.toString()}): review`);
  }
  return (await response.json()) as ReviewState;
}

export class SubtractionRequestError extends Error {
  readonly termId: string | null;

  constructor(message: string, termId: string | null) {
    super(message);
    this.name = "SubtractionRequestError";
    this.termId = termId;
  }
}

export async function createSubtraction(
  add: string[],
  subtract: string[],
  signal?: AbortSignal,
): Promise<SubtractionResult> {
  const response = await fetch("/api/subtractions", {
    body: JSON.stringify({ add, subtract }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    let detail = `Request failed (${response.status.toString()}): subtraction`;
    let termId: string | null = null;
    try {
      const payload: unknown = await response.json();
      if (typeof payload === "object" && payload !== null && "detail" in payload) {
        if (typeof payload.detail === "string") {
          detail = payload.detail;
        } else if (
          typeof payload.detail === "object" &&
          payload.detail !== null &&
          "message" in payload.detail &&
          typeof payload.detail.message === "string"
        ) {
          detail = payload.detail.message;
          if ("term_id" in payload.detail && typeof payload.detail.term_id === "string") {
            termId = payload.detail.term_id;
          }
        }
      }
    } catch {
      // The response did not contain a JSON error detail.
    }
    throw new SubtractionRequestError(detail, termId);
  }
  return (await response.json()) as SubtractionResult;
}

export async function saveFinalVersion(
  workspaceSlug: string,
  trackNumber: number,
  variant: string,
  fileId: string | null,
): Promise<ReviewWorkspace> {
  const response = await fetch(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/tracks/${trackNumber.toString()}/final`,
    {
      body: JSON.stringify({ file_id: fileId, variant }),
      headers: { "Content-Type": "application/json" },
      method: "PUT",
    },
  );
  if (!response.ok) {
    throw new Error(`Request failed (${response.status.toString()}): final version`);
  }
  return (await response.json()) as ReviewWorkspace;
}

const CHANNEL_ROW_SEPARATOR = "::ch";

export function channelRowId(fileId: string, channel: number): string {
  return `${fileId}${CHANNEL_ROW_SEPARATOR}${channel.toString()}`;
}

export function parseChannelRowId(rowId: string): { fileId: string; channel: number | null } {
  const index = rowId.lastIndexOf(CHANNEL_ROW_SEPARATOR);
  if (index < 0) {
    return { channel: null, fileId: rowId };
  }
  const channel = Number(rowId.slice(index + CHANNEL_ROW_SEPARATOR.length));
  if (!Number.isInteger(channel) || channel < 1) {
    return { channel: null, fileId: rowId };
  }
  return { channel, fileId: rowId.slice(0, index) };
}

export function audioUrl(fileId: string): string {
  const source = parseChannelRowId(fileId).fileId;
  return `/api/files/${encodeURIComponent(source)}/audio`;
}
