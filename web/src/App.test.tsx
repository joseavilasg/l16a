import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type { ReviewState } from "./api/review";
import { SONY360RA_PAIRS } from "./lib/workspace";
import { FakeAudioContext, resetAudioFakes } from "./test/audioFakes";

function variantButton(name: RegExp): HTMLElement {
  return within(screen.getByRole("navigation", { name: "Variants" })).getByRole("button", {
    name,
  });
}

const workspaces = [
  {
    name: "Demo",
    slug: "demo",
    track_count: 1,
  },
];

type AppWorkspace = {
  name: string;
  slug: string;
  tracks: {
    album: string;
    artist: string;
    audiost_project: string;
    cover: string;
    explicit?: boolean;
    isrc?: string | null;
    number: number;
    sources?: Record<string, { id: string; provider: string }>;
    title: string;
    versions: { audio: string; label: string }[];
    year: number;
  }[];
};

function initialWorkspace(): AppWorkspace {
  return {
    name: "Demo",
    slug: "demo",
    tracks: [
      {
        album: "Demo",
        artist: "Artist",
        audiost_project: "01. Artist - Demo",
        cover: "cover.png",
        explicit: false,
        number: 1,
        sources: { studio: { id: "584791181", provider: "tidal" } },
        title: "Demo",
        versions: [
          {
            audio:
              "/audiost/output/01. Artist - Demo/BS-Rofo-SW-Fixed/360ra/more_vocals/postprocessed/minus_vocals/360ra_stereo_minus_more_vocals_primary.wav",
            label: "360RA MIX",
          },
        ],
        year: 2026,
      },
    ],
  };
}

function outputFile(
  id: string,
  relativePath: string,
  name: string,
  area: "postprocessed" | "inference" = "postprocessed",
) {
  return {
    area,
    channels: 2,
    id,
    name,
    relative_path: relativePath,
    size_bytes: 100,
  };
}

const catalog = {
  audiost_project: "01. Artist - Demo",
  inputs: [
    {
      area: "input",
      channels: 2,
      id: "input-studio",
      name: "studio.flac",
      relative_path: "studio.flac",
      size_bytes: 100,
    },
    {
      area: "input",
      channels: null,
      id: "input-dolby",
      name: "dolby.m4a",
      relative_path: "dolby.m4a",
      size_bytes: 100,
    },
    {
      area: "input",
      channels: 4,
      id: "input-360-channels",
      name: "360ra_channels.wav",
      relative_path: "_360ra_work/360ra_channels.wav",
      size_bytes: 100,
    },
    ...SONY360RA_PAIRS.map((pair) => ({
      area: "input",
      channels: 2,
      id: `input-360-pair-${pair}`,
      name: `360ra_pair_${pair}.wav`,
      relative_path: `_360ra_work/360ra_pair_${pair}.wav`,
      size_bytes: 100,
    })),
  ],
  outputs: [
    outputFile(
      "sw-inst",
      "BS-Rofo-SW-Fixed/studio/postprocessed/studio_instrumental_mix_SW.wav",
      "studio_instrumental_mix_SW.wav",
    ),
    outputFile(
      "res-inst",
      "BS-Roformer-Resurrection/studio/postprocessed/studio_instrumental_mix_Res.wav",
      "studio_instrumental_mix_Res.wav",
    ),
    outputFile(
      "sw-voc",
      "BS-Rofo-SW-Fixed/studio/postprocessed/studio_vocals_mix_SW.wav",
      "studio_vocals_mix_SW.wav",
    ),
    outputFile(
      "sw-atm",
      "BS-Rofo-SW-Fixed/atmos/postprocessed/all_variants_instrumental_mix.wav",
      "all_variants_instrumental_mix.wav",
    ),
    outputFile(
      "sw-360-profile",
      "BS-Rofo-SW-Fixed/360ra/more_vocals/postprocessed/minus_vocals/360ra_stereo_minus_more_vocals_primary.wav",
      "360ra_stereo_minus_more_vocals_primary.wav",
    ),
    outputFile(
      "sw-360-pair",
      "BS-Rofo-SW-Fixed/360ra/pairs/inferences/1-2/20261224_SW_(vocals).wav",
      "20261224_SW_(vocals).wav",
      "inference",
    ),
  ],
};

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
}

interface TestProfileRevision {
  action: string;
  created_at: string;
  name: string;
  primary: string[];
  rest: string[];
  revision: number;
}

interface TestProfile {
  deleted_at: string | null;
  id: number;
  name: string;
  primary: string[];
  rest: string[];
  revisions: TestProfileRevision[];
}

const ALL_PAIRS = [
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
];

function restFor(primary: string[]): string[] {
  return ALL_PAIRS.filter((pair) => !primary.includes(pair));
}

function revisionFor(
  profile: Pick<TestProfile, "name" | "primary" | "rest">,
  action: string,
  revision: number,
): TestProfileRevision {
  return {
    action,
    created_at: `2026-12-30T00:00:0${revision.toString()}`,
    name: profile.name,
    primary: [...profile.primary],
    rest: [...profile.rest],
    revision,
  };
}

function savedProfile(
  id: number,
  name: string,
  primary: string[],
  rest = restFor(primary),
): TestProfile {
  const base = { name, primary, rest };
  return { ...base, deleted_at: null, id, revisions: [revisionFor(base, "create", 1)] };
}

function profileSchema(profile: TestProfile) {
  return { id: profile.id, name: profile.name, primary: profile.primary, rest: profile.rest };
}

let serverReviewState: ReviewState = { tracks: {}, version: 1 };
let serverWorkspace: AppWorkspace = initialWorkspace();
let serverProfiles: TestProfile[] = [];
let nextProfileId = 1;
let createdWorkspace: AppWorkspace | null = null;
let failingUrls: Set<string> = new Set();
let subtractionRequests: { add: string[]; subtract: string[] }[] = [];
let subtractionFailure: string | null = null;

const sourceProviders = {
  providers: [
    {
      id: "tidal",
      name: "Tidal",
      quality: ["CD", "HI_RES_96"],
      reason: "",
      roles: {
        "360ra": { available: false, reason: "Tidal does not offer 360ra" },
        atmos: { available: true, reason: "" },
        studio: { available: true, reason: "" },
      },
      status: "ready",
      subscription: "TIDAL",
      variants: ["STANDARD", "DOLBY_ATMOS"],
    },
    {
      id: "amazon",
      name: "Amazon",
      quality: ["CD", "HI_RES_96", "HI_RES_192"],
      reason: "",
      roles: {
        "360ra": { available: true, reason: "" },
        atmos: { available: true, reason: "" },
        studio: { available: true, reason: "" },
      },
      status: "ready",
      subscription: "UNLIMITED",
      variants: ["STANDARD", "DOLBY_ATMOS", "SONY_360RA"],
    },
    {
      id: "qobuz",
      name: "Qobuz",
      quality: [],
      reason: "login failed",
      roles: {
        "360ra": { available: false, reason: "login failed" },
        atmos: { available: false, reason: "login failed" },
        studio: { available: false, reason: "login failed" },
      },
      status: "unavailable",
      subscription: "",
      variants: ["STANDARD"],
    },
    {
      id: "deezer",
      name: "Deezer",
      quality: ["MP3_128"],
      reason: "Free account: MP3_128 only",
      roles: {
        "360ra": { available: false, reason: "Free account: MP3_128 only" },
        atmos: { available: false, reason: "Free account: MP3_128 only" },
        studio: { available: false, reason: "Free account: MP3_128 only" },
      },
      status: "unavailable",
      subscription: "Free",
      variants: ["STANDARD"],
    },
  ],
};

const sourceSearchResults = [
  {
    album: "",
    album_id: "",
    artists: ["Artist"],
    duration_ms: 0,
    id: "584791180",
    isrc: "",
    kind: "album",
    provider: "tidal",
    quality: { bit_depth: 24, bitrate: 0, codec: "", format: "flac", sample_rate: 48 },
    role: "studio",
    title: "Demo",
    track_count: 1,
    track_number: 0,
    upc: "123456789012",
    url: "https://tidal.com/album/584791180",
    variant: "STANDARD",
  },
  {
    album: "",
    album_id: "",
    artists: ["Artist"],
    duration_ms: 0,
    id: "584792223",
    isrc: "",
    kind: "album",
    provider: "tidal",
    quality: { bit_depth: 16, bitrate: 768, codec: "EAC3", format: "aac", sample_rate: 48 },
    role: "atmos",
    title: "Demo",
    track_count: 1,
    track_number: 0,
    upc: "123456789012",
    url: "https://tidal.com/album/584792223",
    variant: "DOLBY_ATMOS",
  },
  {
    album: "",
    album_id: "",
    artists: ["Artist"],
    duration_ms: 0,
    id: "B0ALBUM",
    isrc: "",
    kind: "album",
    provider: "amazon",
    quality: { bit_depth: 24, bitrate: 0, codec: "", format: "flac", sample_rate: 48 },
    role: "studio",
    title: "Demo",
    track_count: 1,
    track_number: 0,
    upc: "123456789012",
    url: "https://music.amazon.com/albums/B0ALBUM",
    variant: "STANDARD",
  },
  {
    album: "",
    album_id: "",
    artists: ["Artist"],
    duration_ms: 0,
    id: "B0360ALBUM",
    isrc: "",
    kind: "album",
    provider: "amazon",
    quality: { bit_depth: 24, bitrate: 0, codec: "", format: "mpegh", sample_rate: 48 },
    role: "360ra",
    title: "Demo",
    track_count: 1,
    track_number: 0,
    upc: "123456789012",
    url: "https://music.amazon.com/albums/B0360ALBUM",
    variant: "SONY_360RA",
  },
];

const sourceAlbumDetails: Record<string, unknown> = {
  "amazon:B0ALBUM:STANDARD": {
    artist: "Artist",
    cover_url: "",
    id: "B0ALBUM",
    provider: "amazon",
    quality: { bit_depth: 24, bitrate: 0, codec: "", format: "flac", sample_rate: 48 },
    role: "studio",
    title: "Demo",
    tracks: [
      {
        artists: ["Artist"],
        disc: 1,
        duration_ms: 175000,
        explicit: false,
        id: "B0STUDIO",
        isrc: "USRC00000001",
        number: 1,
        quality: { bit_depth: 24, bitrate: 0, codec: "", format: "flac", sample_rate: 48 },
        role: "studio",
        title: "Demo",
        url: "https://music.amazon.com/tracks/B0STUDIO",
        variant: "STANDARD",
      },
    ],
    upc: "123456789012",
    url: "https://music.amazon.com/albums/B0ALBUM",
    variant: "STANDARD",
    year: 2026,
  },
  "amazon:B0360ALBUM:SONY_360RA": {
    artist: "Artist",
    cover_url: "",
    id: "B0360ALBUM",
    provider: "amazon",
    quality: { bit_depth: 24, bitrate: 0, codec: "", format: "mpegh", sample_rate: 48 },
    role: "360ra",
    title: "Demo",
    tracks: [
      {
        artists: ["Artist"],
        disc: 1,
        duration_ms: 175000,
        explicit: false,
        id: "B0360",
        isrc: "USRC00000001",
        number: 1,
        quality: { bit_depth: 24, bitrate: 0, codec: "", format: "mpegh", sample_rate: 48 },
        role: "360ra",
        title: "Demo",
        url: "https://music.amazon.com/tracks/B0360",
        variant: "SONY_360RA",
      },
    ],
    upc: "123456789012",
    url: "https://music.amazon.com/albums/B0360ALBUM",
    variant: "SONY_360RA",
    year: 2026,
  },
  "tidal:584791180:STANDARD": {
    artist: "Artist",
    cover_url: "",
    id: "584791180",
    provider: "tidal",
    quality: { bit_depth: 24, bitrate: 0, codec: "", format: "flac", sample_rate: 48 },
    role: "studio",
    title: "Demo",
    tracks: [
      {
        artists: ["Artist"],
        disc: 1,
        duration_ms: 175000,
        explicit: false,
        id: "584791181",
        isrc: "USRC00000001",
        number: 1,
        quality: { bit_depth: 24, bitrate: 0, codec: "", format: "flac", sample_rate: 48 },
        role: "studio",
        title: "Demo",
        url: "https://tidal.com/track/584791181",
        variant: "STANDARD",
      },
    ],
    upc: "123456789012",
    url: "https://tidal.com/album/584791180",
    variant: "STANDARD",
    year: 2026,
  },
  "tidal:584792223:DOLBY_ATMOS": {
    artist: "Artist",
    cover_url: "",
    id: "584792223",
    provider: "tidal",
    quality: { bit_depth: 16, bitrate: 768, codec: "EAC3", format: "aac", sample_rate: 48 },
    role: "atmos",
    title: "Demo",
    tracks: [
      {
        artists: ["Artist"],
        disc: 1,
        duration_ms: 175000,
        explicit: false,
        id: "584792237",
        isrc: "USRC00000001",
        number: 1,
        quality: { bit_depth: 16, bitrate: 768, codec: "EAC3", format: "aac", sample_rate: 48 },
        role: "atmos",
        title: "Demo",
        url: "https://tidal.com/track/584792237",
        variant: "DOLBY_ATMOS",
      },
    ],
    upc: "123456789012",
    url: "https://tidal.com/album/584792223",
    variant: "DOLBY_ATMOS",
    year: 2026,
  },
};

function mockFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  if (failingUrls.has(url)) {
    return Promise.resolve(new Response("simulated failure", { status: 500 }));
  }
  if (url === "/api/workspaces" && init?.method !== "POST") {
    return Promise.resolve(jsonResponse(workspaces));
  }
  if (url === "/api/source-catalog/providers") {
    return Promise.resolve(jsonResponse(sourceProviders));
  }
  if (url.startsWith("/api/source-catalog/search")) {
    return Promise.resolve(
      jsonResponse({
        providers: sourceProviders.providers,
        results: sourceSearchResults,
      }),
    );
  }
  if (url.startsWith("/api/source-catalog/albums/")) {
    const parsed = new URL(url, "http://localhost");
    const parts = parsed.pathname.split("/");
    const provider = decodeURIComponent(parts[4] ?? "");
    const id = decodeURIComponent(parts[5] ?? "");
    const variant = parsed.searchParams.get("variant") ?? "";
    const album = sourceAlbumDetails[`${provider}:${id}:${variant}`];
    if (!album) {
      return Promise.resolve(
        new Response(JSON.stringify({ detail: "album not found" }), {
          headers: { "Content-Type": "application/json" },
          status: 502,
        }),
      );
    }
    return Promise.resolve(jsonResponse(album));
  }
  if (url === "/api/workspaces" && init?.method === "POST") {
    const payload = JSON.parse(String(init.body)) as { name: string };
    createdWorkspace = {
      name: payload.name,
      slug: "road-trip-mix",
      tracks: [],
    };
    return Promise.resolve(jsonResponse(createdWorkspace));
  }
  if (url === "/api/workspaces/road-trip-mix") {
    return Promise.resolve(
      createdWorkspace
        ? jsonResponse(createdWorkspace)
        : new Response("not found", { status: 404 }),
    );
  }
  if (url === "/api/workspaces/demo") {
    return Promise.resolve(jsonResponse(serverWorkspace));
  }
  if (url === "/api/workspaces/demo/tracks/1/sources" && init?.method === "PUT") {
    const payload = JSON.parse(String(init.body)) as Record<
      string,
      { id: string; provider: string } | null
    >;
    const track = serverWorkspace.tracks[0];
    if (track) {
      const sources: Record<string, { id: string; provider: string }> = {};
      for (const [role, source] of Object.entries(payload)) {
        if (source) {
          sources[role] = source;
        }
      }
      serverWorkspace = {
        ...serverWorkspace,
        tracks: serverWorkspace.tracks.map((item) =>
          item.number === 1 ? { ...item, sources } : item,
        ),
      };
    }
    return Promise.resolve(jsonResponse(serverWorkspace));
  }
  if (url === "/api/workspaces/demo/tracks/1/sources/360ra/profile-layout") {
    return Promise.resolve(jsonResponse({ source: "360ra", units: ALL_PAIRS }));
  }
  if (url === "/api/workspaces/demo/tracks/1/sources/360ra/profiles/history") {
    return Promise.resolve(
      jsonResponse({
        profiles: [...serverProfiles]
          .sort((left, right) => left.id - right.id)
          .map((profile) => ({
            deleted_at: profile.deleted_at,
            id: profile.id,
            name: profile.name,
            revisions: profile.revisions,
          })),
      }),
    );
  }
  if (url === "/api/workspaces/demo/tracks/1/sources/360ra/profiles") {
    if (init?.method === "POST") {
      const payload = JSON.parse(String(init.body)) as { name: string; primary: string[] };
      const base = { name: payload.name, primary: payload.primary, rest: restFor(payload.primary) };
      const profile: TestProfile = {
        ...base,
        deleted_at: null,
        id: nextProfileId,
        revisions: [revisionFor(base, "create", 1)],
      };
      nextProfileId += 1;
      serverProfiles.push(profile);
      return Promise.resolve(jsonResponse(profileSchema(profile)));
    }
    return Promise.resolve(
      jsonResponse({
        profiles: serverProfiles
          .filter((profile) => profile.deleted_at === null)
          .map(profileSchema),
      }),
    );
  }
  const profileMatch =
    /^\/api\/workspaces\/demo\/tracks\/1\/sources\/360ra\/profiles\/(\d+)(\/restore)?$/.exec(url);
  if (profileMatch) {
    const profileId = Number(profileMatch[1]);
    const profile = serverProfiles.find((item) => item.id === profileId);
    if (!profile) {
      return Promise.resolve(new Response("not found", { status: 404 }));
    }
    if (profileMatch[2] && init?.method === "POST") {
      profile.deleted_at = null;
      profile.revisions.push(revisionFor(profile, "restore", profile.revisions.length + 1));
      return Promise.resolve(jsonResponse(profileSchema(profile)));
    }
    if (init?.method === "DELETE") {
      profile.deleted_at = "2026-12-30T00:00:00";
      profile.revisions.push(revisionFor(profile, "delete", profile.revisions.length + 1));
      return Promise.resolve(jsonResponse(profileSchema(profile)));
    }
    if (init?.method === "PUT") {
      const payload = JSON.parse(String(init.body)) as { name: string; primary: string[] };
      profile.name = payload.name;
      profile.primary = payload.primary;
      profile.rest = restFor(payload.primary);
      profile.revisions.push(revisionFor(profile, "update", profile.revisions.length + 1));
      return Promise.resolve(jsonResponse(profileSchema(profile)));
    }
  }
  if (url === "/api/workspaces/demo/review") {
    if (init?.method === "PUT") {
      serverReviewState = JSON.parse(String(init.body)) as ReviewState;
    }
    return Promise.resolve(jsonResponse(serverReviewState));
  }
  if (url === "/api/workspaces/demo/tracks/1/final" && init?.method === "PUT") {
    const payload = JSON.parse(String(init.body)) as { file_id: string | null; variant: string };
    const label = payload.variant.toUpperCase();
    const track = serverWorkspace.tracks[0];
    const versions = (track?.versions ?? []).filter(
      (version) => version.label.toUpperCase() !== label,
    );
    if (payload.file_id) {
      const selected = catalog.outputs.find((file) => file.id === payload.file_id);
      if (selected) {
        versions.push({ audio: selected.relative_path, label });
      }
    }
    serverWorkspace = {
      ...serverWorkspace,
      tracks: serverWorkspace.tracks.map((item) =>
        item.number === 1 ? { ...item, versions } : item,
      ),
    };
    return Promise.resolve(jsonResponse(serverWorkspace));
  }
  if (url === "/api/audiost-projects/01.%20Artist%20-%20Demo/catalog") {
    return Promise.resolve(jsonResponse(catalog));
  }
  if (url === "/api/subtractions" && init?.method === "POST") {
    subtractionRequests.push(
      JSON.parse(String(init.body)) as { add: string[]; subtract: string[] },
    );
    if (subtractionFailure) {
      return Promise.resolve(
        new Response(JSON.stringify({ detail: subtractionFailure }), {
          headers: { "Content-Type": "application/json" },
          status: 422,
        }),
      );
    }
    return Promise.resolve(
      jsonResponse({
        audio_url: "/api/subtractions/sub-1/audio",
        channels: 2,
        duration_seconds: 2,
        id: "sub-1",
        sample_rate: 1000,
      }),
    );
  }
  if (url === "/api/subtractions/sub-1/audio") {
    return Promise.resolve(
      new Response(JSON.stringify({ channels: 2, duration: 2, sampleRate: 1000 }), {
        status: 200,
      }),
    );
  }
  if (url.startsWith("/api/files/input-360-pair-") && url.endsWith("/audio")) {
    return Promise.resolve(
      new Response(JSON.stringify({ channels: 2, duration: 10, sampleRate: 1000 }), {
        status: 200,
      }),
    );
  }
  return Promise.resolve(new Response("not found", { status: 404 }));
}

describe("App", () => {
  beforeEach(() => {
    resetAudioFakes();
    vi.stubGlobal("AudioContext", FakeAudioContext);
    serverReviewState = { tracks: {}, version: 1 };
    serverWorkspace = initialWorkspace();
    serverProfiles = [];
    nextProfileId = 1;
    createdWorkspace = null;
    failingUrls = new Set();
    subtractionRequests = [];
    subtractionFailure = null;
    window.history.replaceState(
      null,
      "",
      "/workspaces/demo/tracks/1/instrumental/studio-instrumentals",
    );
    window.localStorage.clear();
    document.documentElement.dataset.theme = "";
    vi.stubGlobal("fetch", vi.fn(mockFetch));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the shared workspace header, variant tabs, library and real layout", async () => {
    render(<App />);

    expect(await screen.findByRole("navigation", { name: "Workspace phases" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Track" })).toHaveValue("1");
    expect(variantButton(/Instrumental/)).toHaveAttribute("aria-pressed", "true");
    expect(variantButton(/Vocals Only/)).toBeInTheDocument();
    expect(await screen.findAllByText("studio_instrumental_mix_SW.wav")).not.toHaveLength(0);
    expect(screen.getByText("Studio instrumentals")).toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBe("swiss-poster-v3");
  });

  it("switches variants and keeps isolated layouts", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(variantButton(/Vocals Only/));

    expect(await screen.findByText("Studio vocals")).toBeInTheDocument();
    expect(screen.queryByText("Studio instrumentals")).not.toBeInTheDocument();
    expect(screen.getByText("Vocals Only notes")).toBeInTheDocument();
    expect(variantButton(/Vocals Only/)).toHaveAttribute("aria-pressed", "true");
  });

  it("switches themes and toggles the right panel and its sections", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.selectOptions(screen.getByLabelText("Theme"), "prism");
    expect(document.documentElement.dataset.theme).toBe("prism");
    expect(window.localStorage.getItem("l16a.review.theme")).toBe("prism");

    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Instrumental notes/ }));
    expect(screen.getByLabelText("Add note")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: /Instrumental notes/ }));
    expect(screen.getByLabelText("Add note")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /^Subtract\+/ }));
    expect(screen.getByText("Create result")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: /^Subtract\+/ }));
    expect(screen.getByText("Create result")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Toggle right panel" }));
    expect(screen.getByLabelText("Add note")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();

    const altN = new KeyboardEvent("keydown", {
      altKey: true,
      bubbles: true,
      cancelable: true,
      code: "KeyN",
      key: "n",
    });
    act(() => {
      window.dispatchEvent(altN);
    });
    expect(altN.defaultPrevented).toBe(true);
    expect(screen.getByLabelText("Add note")).toBeVisible();
    expect(screen.getByText("Create result")).toBeVisible();

    act(() => {
      window.dispatchEvent(altN);
    });
    expect(screen.getByLabelText("Add note")).not.toBeVisible();
    expect(screen.getByText("Create result")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Toggle right panel" }));
    const altJ = new KeyboardEvent("keydown", {
      altKey: true,
      bubbles: true,
      cancelable: true,
      code: "KeyJ",
      key: "j",
    });
    act(() => {
      window.dispatchEvent(altJ);
    });
    expect(altJ.defaultPrevented).toBe(true);
    expect(screen.getByText("Create result")).toBeVisible();
    act(() => {
      window.dispatchEvent(altJ);
    });
    expect(screen.getByText("Create result")).not.toBeVisible();
    expect(screen.getByLabelText("Add note")).toBeVisible();

    const altR = new KeyboardEvent("keydown", {
      altKey: true,
      bubbles: true,
      cancelable: true,
      code: "KeyR",
      key: "r",
    });
    act(() => {
      window.dispatchEvent(altR);
    });
    expect(altR.defaultPrevented).toBe(true);
    expect(screen.getByLabelText("Add note")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();
    act(() => {
      window.dispatchEvent(altR);
    });
    expect(screen.getByLabelText("Add note")).toBeVisible();

    fireEvent.keyDown(window, { code: "KeyB", ctrlKey: true, key: "b" });
    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
  });

  it("restores panel visibility from localStorage and persists toggles", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "l16a.review.panels",
      JSON.stringify({ library: false, notes: true, right: true, subtract: false }),
    );
    const { unmount } = render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();
    expect(screen.getByLabelText("Add note")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Instrumental notes/ }));
    expect(JSON.parse(window.localStorage.getItem("l16a.review.panels") ?? "{}")).toEqual({
      library: false,
      notes: false,
      right: true,
      subtract: true,
    });
    expect(screen.getByText("Create result")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Toggle right panel" }));
    expect(JSON.parse(window.localStorage.getItem("l16a.review.panels") ?? "{}")).toEqual({
      library: false,
      notes: false,
      right: false,
      subtract: true,
    });

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          code: "KeyB",
          ctrlKey: true,
          key: "b",
        }),
      );
    });
    expect(JSON.parse(window.localStorage.getItem("l16a.review.panels") ?? "{}")).toEqual({
      library: true,
      notes: false,
      right: false,
      subtract: true,
    });

    unmount();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    expect(screen.getByLabelText("Filter files")).toBeVisible();
    expect(screen.getByText("Instrumental notes")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();
  });

  it("falls back to default panels when stored visibility is invalid", async () => {
    window.localStorage.setItem("l16a.review.panels", "not-json");
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    expect(screen.getByLabelText("Filter files")).toBeVisible();
    expect(screen.getByText("Instrumental notes")).toBeVisible();
    expect(screen.getByText("Create result")).toBeVisible();
  });

  it("keeps the library state when the panel is closed and reopened", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    fireEvent.change(screen.getByLabelText("Filter files"), { target: { value: "vocals" } });
    await user.click(screen.getByRole("button", { name: "Atmos" }));
    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).toHaveValue("vocals");
    expect(screen.getByRole("button", { name: "Atmos" })).toHaveAttribute("aria-pressed", "true");
  });

  it("filters the library, adds files and manages layouts", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    fireEvent.change(screen.getByLabelText("Filter files"), { target: { value: "vocals" } });
    const library = screen.getByLabelText("Filter files").closest("aside") as HTMLElement;
    expect(within(library).queryByText("studio_instrumental_mix_SW.wav")).not.toBeInTheDocument();
    expect(within(library).getAllByText("studio_vocals_mix_SW.wav").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Filter files"), { target: { value: "" } });

    await user.click(
      screen.getByRole("button", { name: "Add studio_vocals_mix_SW.wav to layout" }),
    );
    expect(await screen.findByText("Vocals Only")).toBeInTheDocument();
    expect(screen.getAllByText("studio_vocals_mix_SW.wav").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "New layout" }));
    expect(screen.getByText("Layout 2")).toBeInTheDocument();
    expect(await screen.findByText("Drag files here to add tracks")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rename Layout 2" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Layout 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Mix B");
    await user.keyboard("{Enter}");
    expect(screen.getByText("Mix B")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Mix B" }));
    expect(screen.getByRole("button", { name: "Remove Mix B" })).toHaveTextContent("Delete?");
    await user.click(screen.getByRole("button", { name: "Remove Mix B" }));
    expect(screen.queryByText("Mix B")).not.toBeInTheDocument();
  });

  it("persists layouts with their mix state and restores them", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    const gain = await screen.findByLabelText("Gain studio_instrumental_mix_SW.wav");
    fireEvent.change(gain, {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByLabelText("Balance studio_instrumental_mix_SW.wav"), {
      target: { value: "-25" },
    });
    await user.click(screen.getAllByRole("button", { name: "Solo" })[0] as HTMLElement);
    await waitFor(() => {
      const layouts = serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.layouts;
      expect(layouts?.[0]?.rows[0]).toMatchObject({
        balance: -25,
        file_id: "sw-inst",
        gain: 4,
        mute: false,
        solo: true,
      });
      expect(layouts?.[0]?.rows[1]).toMatchObject({
        file_id: "res-inst",
        mute: true,
        solo: false,
      });
    });

    await user.click(screen.getByRole("button", { name: "New layout" }));
    await user.click(screen.getByRole("button", { name: "Rename Layout 2" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Layout 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Saved Mix");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      const layouts = serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.layouts;
      expect(layouts?.map((layout) => layout.name)).toEqual(["Studio instrumentals", "Saved Mix"]);
    });
  });

  it("restores saved layouts and their mix from review.json", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [],
              layouts: [
                {
                  id: "restored",
                  name: "Restored Mix",
                  rows: [
                    {
                      balance: 10,
                      file_id: "sw-inst",
                      gain: 5,
                      mute: false,
                      solo: false,
                    },
                  ],
                },
              ],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);
    await screen.findByText("Restored Mix");
    expect(screen.getByLabelText("Gain studio_instrumental_mix_SW.wav")).toHaveValue("5");
    expect(screen.getByLabelText("Balance studio_instrumental_mix_SW.wav")).toHaveValue("10");
    expect(screen.queryByText("Studio instrumentals")).not.toBeInTheDocument();
  });

  it("expands a multichannel input into a removable channel group", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(screen.getByRole("button", { name: "Add 360ra_channels.wav to layout" }));
    expect(
      await screen.findByRole("button", { name: "Toggle 360ra_channels.wav channels" }),
    ).toBeInTheDocument();
    for (let channel = 1; channel <= 4; channel += 1) {
      expect(
        screen.getByLabelText(`Gain 360ra_channels.wav Ch ${channel.toString()}`),
      ).toBeInTheDocument();
    }

    const secondRow = screen.getByTestId("track-row-input-360-channels::ch2");
    fireEvent.change(within(secondRow).getByLabelText("Gain 360ra_channels.wav Ch 2"), {
      target: { value: "3" },
    });
    await user.click(within(secondRow).getByRole("button", { name: "Solo" }));
    await waitFor(() => {
      const rows =
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.layouts?.[0]?.rows;
      expect(rows?.find((row) => row.file_id === "input-360-channels::ch2")).toMatchObject({
        file_id: "input-360-channels::ch2",
        gain: 3,
        mute: false,
        solo: true,
      });
      expect(rows?.find((row) => row.file_id === "input-360-channels::ch1")).toMatchObject({
        mute: true,
        solo: false,
      });
    });

    await user.click(screen.getByRole("button", { name: "Remove 360ra_channels.wav group" }));
    expect(
      screen.getByRole("button", { name: "Remove 360ra_channels.wav group" }),
    ).toHaveTextContent("Remove?");
    await user.click(screen.getByRole("button", { name: "Remove 360ra_channels.wav group" }));
    await waitFor(() => {
      const rows =
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.layouts?.[0]?.rows;
      expect(rows?.some((row) => row.file_id.startsWith("input-360-channels::ch"))).toBe(false);
    });
    expect(
      screen.queryByRole("button", { name: "Toggle 360ra_channels.wav channels" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Gain 360ra_channels.wav Ch 1")).not.toBeInTheDocument();

    fireEvent.drop(screen.getByLabelText("Tracks"), {
      dataTransfer: { getData: () => "input-360-channels" },
    });
    expect(
      await screen.findByRole("button", { name: "Toggle 360ra_channels.wav channels" }),
    ).toBeInTheDocument();
  });

  it("persists the final version in workspace.yaml and clears it", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(
      await screen.findByRole("button", {
        name: "Set studio_instrumental_mix_SW.wav as final version",
      }),
    );
    await waitFor(() =>
      expect(serverWorkspace.tracks[0]?.versions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            audio: "BS-Rofo-SW-Fixed/studio/postprocessed/studio_instrumental_mix_SW.wav",
            label: "INSTRUMENTAL",
          }),
        ]),
      ),
    );
    expect(
      await screen.findByText("studio_instrumental_mix_SW.wav", { selector: "p" }),
    ).toBeInTheDocument();
    expect(variantButton(/Instrumental/)).toHaveAttribute("title", "Final set");

    await user.click(
      screen.getByRole("button", {
        name: "Remove studio_instrumental_mix_SW.wav as final version",
      }),
    );
    await waitFor(() =>
      expect(
        serverWorkspace.tracks[0]?.versions.some((version) => version.label === "INSTRUMENTAL"),
      ).toBe(false),
    );
    expect(variantButton(/Instrumental/)).toHaveAttribute("title", "No final yet");
  });

  it("shows the manifest final version in its variant tab and notes", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(variantButton(/360RA Mix/));

    expect(variantButton(/360RA Mix/)).toHaveAttribute("title", "Final set");
    expect(await screen.findByText("360RA Mix notes")).toBeInTheDocument();
    expect(
      screen.getAllByText("360ra_stereo_minus_more_vocals_primary.wav").length,
    ).toBeGreaterThan(0);
  });

  it("shows workspace errors and ignores unknown theme values", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("fail", { status: 500 }))),
    );
    render(<App />);

    expect(
      await screen.findByText("Request failed (500): /api/workspaces/demo"),
    ).toBeInTheDocument();
  });

  it("shows the selection time in notes and saves new comments", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const input = screen.getByLabelText("Add note");
    expect(input).toHaveAttribute("placeholder", "Note at 00:00.000000, then Ctrl+Enter");

    const wave = screen.getByTestId("wave-cell-sw-inst");
    Object.defineProperty(wave, "getBoundingClientRect", {
      value: () => ({
        bottom: 100,
        height: 100,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    fireEvent.click(wave, { clientX: 50 });
    await waitFor(() =>
      expect(input).toHaveAttribute("placeholder", "Note at 00:45.000000, then Ctrl+Enter"),
    );

    await user.type(input, "Keep this detail");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(await screen.findByText("Keep this detail")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "00:45.000000" })).toBeInTheDocument();
    expect(serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments).toEqual([
      expect.objectContaining({ text: "Keep this detail", time_seconds: 45 }),
    ]);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("highlights every note when a grouped marker is clicked", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [
                { id: "c1", media_file_id: null, text: "First", time_seconds: 20 },
                { id: "c2", media_file_id: null, text: "Second", time_seconds: 20 },
                { id: "c3", media_file_id: null, text: "Third", time_seconds: 20 },
              ],
            },
          },
        },
      },
      version: 1,
    };
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("First");
    await user.click(screen.getByRole("button", { name: "Notes at 00:20.000000 (3)" }));
    const activeNotes = [...document.querySelectorAll('[class*="commentActive"]')];
    expect(activeNotes).toHaveLength(3);
    expect(activeNotes.map((note) => note.textContent)).toEqual([
      expect.stringContaining("First"),
      expect.stringContaining("Second"),
      expect.stringContaining("Third"),
    ]);
  });

  it("creates general notes tagged with a layout track", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const input = await screen.findByLabelText("Add note");
    const trackSelect = screen.getByLabelText("Note track");
    expect(
      within(trackSelect).getByRole("option", { name: "studio_instrumental_mix_SW.wav" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /At 00:00\.000000/ }));
    await user.selectOptions(trackSelect, "studio_instrumental_mix_SW.wav");
    await user.type(input, "Overall impression");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });

    await waitFor(() => {
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
      ).toEqual([
        expect.objectContaining({
          media_file_id: "sw-inst",
          text: "Overall impression",
          time_seconds: null,
        }),
      ]);
    });
    expect(screen.getByRole("heading", { name: "General" })).toBeInTheDocument();
    const note = screen.getByText("Overall impression").closest("li");
    expect(note).not.toBeNull();
    if (note) {
      expect(within(note).getByText("studio_instrumental_mix_SW.wav")).toBeInTheDocument();
    }
  });

  it("centers an off-screen note in the zoomed timeline when its timestamp is clicked", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [{ id: "c1", media_file_id: null, text: "Far note", time_seconds: 120 }],
            },
          },
        },
      },
      version: 1,
    };
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("Far note");
    await waitFor(() =>
      expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("03:00.000"),
    );
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() =>
      expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("01:30.000"),
    );
    expect(
      screen.queryByRole("button", { name: "Comment at 02:00.000000: Far note" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "02:00.000000" }));
    await waitFor(() =>
      expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("02:45.000"),
    );
    const marker = screen.getByRole("button", {
      name: "Comment at 02:00.000000: Far note",
    });
    expect(marker.style.left).toBe("50%");
  });

  it("creates notes at sample precision from the timeline selection", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const input = await screen.findByLabelText("Add note");
    const wave = screen.getByTestId("wave-cell-sw-inst");
    Object.defineProperty(wave, "getBoundingClientRect", {
      value: () => ({
        bottom: 100,
        height: 100,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    fireEvent.click(wave, { clientX: 50.0001 });
    await waitFor(() =>
      expect(input).toHaveAttribute("placeholder", "Note at 00:45.000083, then Ctrl+Enter"),
    );
    await user.type(input, "Sample precise note");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    await waitFor(() =>
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments?.[0]
          ?.time_seconds,
      ).toBe(2160004 / 48000),
    );
    expect(screen.getByRole("button", { name: "00:45.000083" })).toBeInTheDocument();
  });

  it("serializes review saves so a stale response cannot overwrite new notes", async () => {
    const user = userEvent.setup();
    const pendingPuts: { body: ReviewState; resolve: () => void }[] = [];
    const baseFetch = vi.fn(mockFetch);
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/workspaces/demo/review" && init?.method === "PUT") {
          const body = JSON.parse(String(init.body)) as ReviewState;
          return new Promise<Response>((resolve) => {
            pendingPuts.push({
              body,
              resolve: () => {
                serverReviewState = body;
                resolve(jsonResponse(body));
              },
            });
          });
        }
        return baseFetch(input, init);
      }),
    );
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const input = await screen.findByLabelText("Add note");
    await waitFor(() => expect(screen.queryByText("Saving...")).not.toBeInTheDocument());
    expect(pendingPuts).toHaveLength(0);

    await user.type(input, "first note");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(pendingPuts).toHaveLength(1);
    expect(
      pendingPuts[0]?.body.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
    ).toHaveLength(1);

    await user.type(input, "second note");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(pendingPuts).toHaveLength(1);

    await act(async () => {
      pendingPuts[0]?.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(pendingPuts).toHaveLength(2));
    expect(
      pendingPuts[1]?.body.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
    ).toHaveLength(2);

    await act(async () => {
      pendingPuts[1]?.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText("Saved")).toBeInTheDocument());
    expect(
      serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
    ).toHaveLength(2);
  });

  it("moves a comment marker to a new timestamp, reorders the notes and persists it", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [
                { id: "c1", media_file_id: null, text: "First note", time_seconds: 10 },
                { id: "c2", media_file_id: null, text: "Second note", time_seconds: 20 },
              ],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);
    await screen.findByText("Second note");
    const ruler = screen.getByLabelText("Loop selection ruler");
    Object.defineProperty(ruler, "getBoundingClientRect", {
      value: () => ({
        bottom: 28,
        height: 28,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });

    const marker = screen.getByRole("button", {
      name: "Comment at 00:20.000000: Second note",
    });
    fireEvent.pointerDown(marker, { button: 0, clientX: (20 / 180) * 200, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: (3 / 180) * 200, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: (3 / 180) * 200, pointerId: 1 });

    await waitFor(() => {
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments?.find(
          (comment) => comment.id === "c2",
        )?.time_seconds,
      ).toBe(3);
    });
    expect(
      screen.getByRole("button", { name: "Comment at 00:03.000000: Second note" }),
    ).toBeInTheDocument();
    const firstRow = screen.getByText("First note").closest("li");
    const secondRow = screen.getByText("Second note").closest("li");
    expect(firstRow && secondRow).not.toBeNull();
    if (firstRow && secondRow) {
      expect(
        secondRow.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it("edits and deletes saved comments", async () => {
    const user = userEvent.setup();
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [{ id: "c1", media_file_id: null, text: "Old note", time_seconds: 12.5 }],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);

    await user.dblClick(await screen.findByText("Old note"));
    const editor = screen.getByLabelText("Edit note 00:12.500000 text");
    await user.clear(editor);
    await user.type(editor, "Updated note");
    fireEvent.keyDown(editor, { ctrlKey: true, key: "Enter" });
    await waitFor(() => {
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
      ).toEqual([expect.objectContaining({ id: "c1", text: "Updated note", time_seconds: 12.5 })]);
    });
    expect(screen.getByText("Updated note")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete note 00:12.500000" }));
    expect(screen.getByRole("button", { name: "Delete note 00:12.500000" })).toHaveTextContent(
      "Delete?",
    );
    await user.click(screen.getByRole("button", { name: "Delete note 00:12.500000" }));
    await waitFor(() => {
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
      ).toEqual([]);
    });
    expect(screen.queryByText("Updated note")).not.toBeInTheDocument();
  });

  it("restores saved comments for the active variant", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [
                { id: "c1", media_file_id: null, text: "Restored note", time_seconds: 12.5 },
              ],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);

    expect(await screen.findByText("Restored note")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "00:12.500000" })).toBeInTheDocument();
  });

  it("updates the track selector from the shared header", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.selectOptions(screen.getByLabelText("Track"), "1");

    expect(variantButton(/Instrumental/)).toBeInTheDocument();
    expect(screen.getByLabelText("Track")).toHaveValue("1");
  });

  it("opens the start screen at the root route and follows an existing workspace", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "l16a" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /Demo/ }));
    expect(await screen.findByRole("columnheader", { name: "Sources" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/workspaces/demo");
  });

  it("shows the workspace overview from real workspace and catalog data", async () => {
    window.history.replaceState(null, "", "/workspaces/demo");
    render(<App />);

    expect(await screen.findByRole("columnheader", { name: "Sources" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "1 / 4" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "✓ Done" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("checkbox", { name: "Select all" })).toBeInTheDocument();
  });

  it("toggles overview selections, starts jobs and opens phase cells", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/workspaces/demo");
    render(<App />);
    await screen.findByRole("columnheader", { name: "Sources" });

    const selectAll = screen.getByRole("checkbox", { name: "Select all" });
    await user.click(selectAll);
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await user.click(selectAll);
    expect(screen.getByText("0 selected")).toBeInTheDocument();

    const selectRow = screen.getByRole("checkbox", { name: "Select Demo" });
    await user.click(selectRow);
    await user.click(selectRow);
    expect(screen.getByText("0 selected")).toBeInTheDocument();
    await user.click(selectRow);

    await user.click(screen.getByRole("button", { name: "Download and prepare" }));
    expect(await screen.findByText("Download and prepare · 1 track(s)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByText("Download and prepare · 1 track(s)")).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "Separate on Colab" }));
    expect(await screen.findByText("Colab batch · 1 track(s)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    const row = screen.getByText("Demo", { selector: "strong" }).closest("tr") as HTMLElement;
    await user.click(within(row).getAllByRole("button")[0] as HTMLElement);
    await waitFor(() => expect(window.location.pathname).toBe("/workspaces/demo/sources"));
  });

  it("opens a workspace or its sources from the start actions", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "l16a" });

    await user.click(screen.getByRole("button", { name: /Open workspace/ }));
    expect(await screen.findByRole("columnheader", { name: "Sources" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/workspaces/demo");

    await user.click(screen.getByRole("button", { name: "Start screen" }));
    await screen.findByRole("heading", { level: 1, name: "l16a" });
    await user.click(screen.getByRole("button", { name: /Search a song or album/ }));
    expect(await screen.findByLabelText("Search")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/workspaces/demo/sources");
  });

  it("shows all providers with failures, searches gomusic candidates and saves a source", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/workspaces/demo");
    render(<App />);
    await screen.findByRole("columnheader", { name: "Sources" });

    await user.click(screen.getByRole("button", { name: "Sources" }));
    const search = await screen.findByLabelText("Search");
    expect(window.location.pathname).toBe("/workspaces/demo/sources");
    expect(screen.queryByRole("button", { name: "Tidal ✓" })).not.toBeInTheDocument();

    await user.type(search, "Demo");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("button", { name: /^Results/ })).toBeInTheDocument();
    const tidal = await screen.findByRole("button", { name: "Tidal ✓" });
    expect(screen.getByRole("button", { name: "Amazon ✓" })).toBeInTheDocument();
    expect(screen.getByTitle("login failed")).toHaveTextContent("Qobuz ✕");
    expect(screen.getByTitle("Free account: MP3_128 only")).toHaveTextContent("Deezer ✕");
    await user.click(tidal);
    expect(tidal).toHaveAttribute("aria-pressed", "false");
    expect(tidal).toHaveTextContent("Tidal off");
    await user.click(tidal);
    const studioSection = screen.getByRole("heading", { name: "Studio" }).closest("section");
    expect(studioSection).not.toBeNull();
    const amazon = within(studioSection as HTMLElement).getByRole("radio", {
      name: /Amazon/,
    });
    await user.click(amazon);
    await waitFor(() => expect(amazon).toBeChecked());
    expect(screen.getByText("Current: Amazon · B0STUDIO")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(screen.getByText("Search to see results.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Open Demo" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("retries failed providers from the source bar", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/workspaces/demo/sources");
    render(<App />);
    await user.type(await screen.findByLabelText("Search"), "Demo");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByTitle("Free account: MP3_128 only");

    const callsBefore = vi.mocked(fetch).mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(callsBefore));
    expect(screen.getByTitle("Free account: MP3_128 only")).toBeInTheDocument();
  });

  it("edits and saves 360RA profiles with listening controls and stale warning", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/workspaces/demo/profiles");
    render(<App />);
    expect(await screen.findByText(/Profiles of/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "+ New profile" }));
    const nameInput = screen.getByLabelText("Profile name");
    await user.clear(nameInput);
    await user.type(nameInput, "more_vocals");
    await user.click(
      within(screen.getByRole("group", { name: "Group of pair 7-8" })).getByRole("button", {
        name: "Primary",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Solo pair 7-8" }));
    await user.click(screen.getByRole("button", { name: "Mute pair 1-2" }));
    await user.click(screen.getByRole("button", { name: "Listen Primary" }));
    await user.click(screen.getByRole("button", { name: "Listen Rest" }));
    await user.click(screen.getByRole("button", { name: "Listen All" }));
    await user.click(screen.getByRole("button", { name: "Solo pair 7-8" }));
    await user.click(screen.getByRole("button", { name: "Mute pair 1-2" }));
    await user.click(screen.getByRole("button", { name: "▷ Play" }));
    expect(await screen.findByRole("button", { name: "❚❚ Pause" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "❚❚ Pause" }));

    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(
      screen.getByText(/A final version uses this profile\. Saving marks it/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save anyway" }));

    await waitFor(() =>
      expect(serverProfiles[0]).toMatchObject({
        name: "more_vocals",
        primary: ["7-8"],
        rest: [
          "1-2",
          "3-4",
          "5-6",
          "9-10",
          "11-12",
          "13-14",
          "15-16",
          "17-18",
          "19-20",
          "21-22",
          "23-24",
        ],
      }),
    );
  });

  it("shows the profile ruler, real pair rows and soft-deletes and restores from history", async () => {
    const user = userEvent.setup();
    serverProfiles = [
      savedProfile(1, "more_vocals", ["7-8"]),
      savedProfile(2, "fewer_vocals", ["7-8"]),
    ];
    nextProfileId = 3;
    window.history.replaceState(null, "", "/workspaces/demo/profiles");
    render(<App />);
    expect(await screen.findByRole("slider", { name: "Profile timeline" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("00:10.000"),
    );
    expect(screen.getByText("Pair 1-2")).toBeInTheDocument();
    expect(screen.getByText("Pair 23-24")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete profile fewer_vocals" }));
    expect(screen.getByRole("button", { name: "Delete profile fewer_vocals" })).toHaveTextContent(
      "Delete?",
    );
    await user.click(screen.getByRole("button", { name: "Delete profile fewer_vocals" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Delete profile fewer_vocals" }),
      ).not.toBeInTheDocument(),
    );
    expect(serverProfiles.find((profile) => profile.id === 2)?.deleted_at).not.toBeNull();
    expect(screen.getByRole("button", { name: "Delete profile more_vocals" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByRole("region", { name: "Profile history" })).toBeInTheDocument();
    expect(await screen.findByText("Deleted")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Restore" }));
    expect(
      await screen.findByRole("button", { name: "Delete profile fewer_vocals" }),
    ).toBeInTheDocument();
    expect(serverProfiles.find((profile) => profile.id === 2)?.deleted_at).toBeNull();
  });

  it("handles profile tracks without 360RA pair audio and seeks from the profile ruler", async () => {
    const user = userEvent.setup();
    const baseFetch = vi.fn(mockFetch);
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith("/catalog")) {
          return Promise.resolve(
            jsonResponse({ audiost_project: "01. Artist - Demo", inputs: [], outputs: [] }),
          );
        }
        return baseFetch(input, init);
      }),
    );
    serverProfiles = [savedProfile(1, "more_vocals", ["7-8"])];
    nextProfileId = 2;
    window.history.replaceState(null, "", "/workspaces/demo/profiles");
    render(<App />);
    expect(
      await screen.findByText(/No 360RA pair audio found\. Run preparation/),
    ).toBeInTheDocument();
    const timeline = screen.getByRole("slider", { name: "Profile timeline" });
    Object.defineProperty(timeline, "getBoundingClientRect", {
      value: () => ({
        bottom: 34,
        height: 34,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
      }),
    });
    await user.click(timeline);
    fireEvent.keyDown(timeline, { key: "ArrowRight" });
    fireEvent.keyDown(timeline, { key: "ArrowLeft" });
    await user.click(screen.getByRole("button", { name: "▷ Play" }));
    expect(await screen.findByText(/No 360RA pair audio found for this track/)).toBeInTheDocument();
  });

  it("shows a profile catalog error", async () => {
    failingUrls.add("/api/audiost-projects/01.%20Artist%20-%20Demo/catalog");
    window.history.replaceState(null, "", "/workspaces/demo/profiles");
    render(<App />);
    expect(
      await screen.findByText(
        "Request failed (500): /api/audiost-projects/01.%20Artist%20-%20Demo/catalog",
      ),
    ).toBeInTheDocument();
  });

  it("zooms the profile timeline with controls, keys and wheel shortcuts", async () => {
    const user = userEvent.setup();
    serverProfiles = [savedProfile(1, "more_vocals", ["7-8"])];
    nextProfileId = 2;
    window.history.replaceState(null, "", "/workspaces/demo/profiles");
    render(<App />);
    const timeline = await screen.findByRole("slider", { name: "Profile timeline" });
    Object.defineProperty(timeline, "getBoundingClientRect", {
      value: () => ({
        bottom: 34,
        height: 34,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
      }),
    });
    await waitFor(() => expect(timeline).toHaveAttribute("aria-valuemax", "10"));

    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(timeline).toHaveAttribute("aria-valuemax", "5"));
    fireEvent.keyDown(timeline, { key: "+" });
    await waitFor(() => expect(timeline).toHaveAttribute("aria-valuemax", "3"));
    fireEvent.keyDown(timeline, { key: "-" });
    await waitFor(() => expect(timeline).toHaveAttribute("aria-valuemax", "5"));
    fireEvent.keyDown(timeline, { key: "0" });
    await waitFor(() => expect(timeline).toHaveAttribute("aria-valuemax", "10"));

    fireEvent.wheel(timeline, { altKey: true, clientX: 100, deltaY: -100 });
    await waitFor(() => expect(timeline).toHaveAttribute("aria-valuemax", "9"));
    expect(timeline).toHaveAttribute("aria-valuemin", "1");
    fireEvent.wheel(timeline, { deltaY: 100, shiftKey: true });
    await waitFor(() => expect(timeline).toHaveAttribute("aria-valuemin", "2"));

    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    await waitFor(() => expect(timeline).toHaveAttribute("aria-valuemax", "10"));
    expect(timeline).toHaveAttribute("aria-valuemin", "0");
  });

  it("shows the publish mockup rows and render/upload simulation", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/workspaces/demo/publish");
    render(<App />);
    await screen.findByText("Instrumental");

    expect(screen.getAllByText("Not rendered")).toHaveLength(1);
    expect(screen.getAllByText("No final version")).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: "Render 4K" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Choose in Review" })).toHaveLength(3);

    await user.click(screen.getAllByRole("button", { name: "Render 4K" })[0] as HTMLElement);
    expect(await screen.findByText("Rendering…")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Video ready")).toBeInTheDocument(), {
      timeout: 2000,
    });
    await user.click(screen.getByRole("button", { name: "Preview upload" }));
    expect(await screen.findByText("Private")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Upload as private" }));
    await waitFor(() => expect(screen.getByText("Uploaded · private")).toBeInTheDocument(), {
      timeout: 2000,
    });
  });

  it("navigates workspace phases, track selector and start link from the chrome", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/workspaces/demo");
    render(<App />);
    await screen.findByRole("columnheader", { name: "Sources" });

    await user.selectOptions(screen.getByLabelText("Track"), "1");
    expect(`${window.location.pathname}${window.location.search}`).toBe("/workspaces/demo?track=1");
    await user.click(screen.getByRole("button", { name: "Profiles" }));
    expect(await screen.findByText(/Profiles of/)).toBeInTheDocument();
    expect(`${window.location.pathname}${window.location.search}`).toBe(
      "/workspaces/demo/profiles?track=1",
    );

    await user.selectOptions(await screen.findByLabelText("Track"), "1");
    expect(window.location.pathname).toBe("/workspaces/demo/profiles");
    await user.click(screen.getByRole("button", { name: "Overview" }));
    expect(await screen.findByRole("columnheader", { name: "Sources" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review" }));
    await waitFor(() =>
      expect(window.location.pathname).toMatch(/^\/workspaces\/demo\/tracks\/1\/instrumental/),
    );
  });

  it("returns from a workspace to the start screen", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/workspaces/demo");
    render(<App />);
    await screen.findByRole("columnheader", { name: "Sources" });

    await user.click(screen.getByRole("button", { name: "Start screen" }));
    expect(await screen.findByRole("heading", { level: 1, name: "l16a" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
  });

  it("creates a workspace from the start screen and opens the empty overview", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "l16a" });

    await user.click(screen.getByRole("button", { name: /New workspace/ }));
    await user.type(screen.getByLabelText("Workspace name"), "Road Trip Mix");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(
      await screen.findByRole("heading", { level: 3, name: "Road Trip Mix" }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/workspaces/road-trip-mix");
    expect(screen.getByText("This workspace has no tracks yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Profiles" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(window.location.pathname).toBe("/workspaces/road-trip-mix/publish");
    expect(screen.getByText("This workspace has no tracks yet.")).toBeInTheDocument();
  });

  it("shows start screen errors when loading or creating workspaces fails", async () => {
    const user = userEvent.setup();
    failingUrls.add("/api/workspaces");
    window.history.replaceState(null, "", "/");
    render(<App />);
    expect(await screen.findByText("Request failed (500): /api/workspaces")).toBeInTheDocument();

    failingUrls.delete("/api/workspaces");
    failingUrls.add("/api/workspaces");
    await user.click(screen.getByRole("button", { name: /New workspace/ }));
    await user.type(screen.getByLabelText("Workspace name"), "Broken");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Could not create workspace (500)")).toBeInTheDocument();
  });

  it("opens a review phase from an overview cell and handles a missing catalog", async () => {
    const user = userEvent.setup();
    failingUrls.add("/api/audiost-projects/01.%20Artist%20-%20Demo/catalog");
    window.history.replaceState(null, "", "/workspaces/demo");
    render(<App />);
    await screen.findByRole("columnheader", { name: "Sources" });

    await user.click(screen.getByRole("button", { name: "1 / 4" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/instrumental"),
    );
  });

  it("shows a workspace error page and returns to start", async () => {
    const user = userEvent.setup();
    failingUrls.add("/api/workspaces/demo");
    window.history.replaceState(null, "", "/workspaces/demo");
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Could not open workspace" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to start" }));
    expect(await screen.findByRole("heading", { level: 1, name: "l16a" })).toBeInTheDocument();
  });

  it("loads, duplicates and deletes profiles with a save error", async () => {
    const user = userEvent.setup();
    const rest = [
      "1-2",
      "3-4",
      "5-6",
      "9-10",
      "11-12",
      "13-14",
      "15-16",
      "17-18",
      "19-20",
      "21-22",
      "23-24",
    ];
    serverProfiles = [savedProfile(1, "more_vocals", ["7-8"], rest)];
    nextProfileId = 2;
    window.history.replaceState(null, "", "/workspaces/demo/profiles");
    render(<App />);
    expect(await screen.findByText(/Profiles of/)).toBeInTheDocument();

    expect(await screen.findByRole("button", { name: "more_vocals" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(screen.getByLabelText("Profile name")).toHaveValue("more_vocals_copy");
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Delete?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete?" }));
    expect(screen.getByLabelText("Profile name")).toHaveValue("more_vocals");

    await user.click(
      within(screen.getByRole("group", { name: "Group of pair 1-2" })).getByRole("button", {
        name: "Primary",
      }),
    );
    failingUrls.add("/api/workspaces/demo/tracks/1/sources/360ra/profiles/1");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    await user.click(screen.getByRole("button", { name: "Save anyway" }));
    expect(await screen.findByText("Could not save profile (500)")).toBeInTheDocument();
  });

  it("shows a profiles loading error", async () => {
    failingUrls.add("/api/workspaces/demo/tracks/1/sources/360ra/profile-layout");
    window.history.replaceState(null, "", "/workspaces/demo/profiles");
    render(<App />);
    expect(
      await screen.findByText(
        "Request failed (500): /api/workspaces/demo/tracks/1/sources/360ra/profile-layout",
      ),
    ).toBeInTheDocument();
  });

  it("opens a review variant from Publish", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/workspaces/demo/publish");
    render(<App />);
    await screen.findByText("Instrumental");

    await user.click(screen.getAllByRole("button", { name: "Choose in Review" })[0] as HTMLElement);
    await waitFor(() =>
      expect(window.location.pathname).toMatch(/^\/workspaces\/demo\/tracks\/1\/instrumental/),
    );
  });

  it("opens a deep link to a layout by its name", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [],
              layouts: [
                { id: "ws-a", name: "My Picks", rows: [] },
                { id: "ws-b", name: "Other", rows: [] },
              ],
            },
          },
        },
      },
      version: 1,
    };
    window.history.replaceState(null, "", "/workspaces/demo/tracks/1/instrumental/other");
    render(<App />);

    expect(await screen.findByRole("button", { name: "Other" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/instrumental/other");
  });

  it("updates the URL for variant, layout, rename and history navigation", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(variantButton(/Vocals Only/));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/studio-vocals"),
    );

    await user.click(screen.getByRole("button", { name: "New layout" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/layout-2"),
    );

    await user.click(screen.getByRole("button", { name: "Rename Layout 2" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Layout 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Lead vocals");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/lead-vocals"),
    );

    await user.click(screen.getByRole("button", { name: "Studio vocals" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/studio-vocals"),
    );

    act(() => {
      window.history.back();
    });
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/lead-vocals"),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Lead vocals" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  it("creates a subtraction, persists its formula and manages the virtual row", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    expect(screen.getByRole("button", { name: "Create result" })).toBeDisabled();
    const picker = screen.getByLabelText("Choose a term");
    await user.selectOptions(picker, "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(picker, "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    expect(screen.getByRole("button", { name: "Create result" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Create result" }));
    await waitFor(() => expect(screen.getAllByText(/^Virtual:/).length).toBeGreaterThan(0));
    expect(subtractionRequests).toEqual([{ add: ["input-studio"], subtract: ["sw-inst"] }]);
    expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument();
    await waitFor(() => {
      const stored = serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.formulas;
      expect(stored?.[0]).toMatchObject({ add: ["input-studio"], subtract: ["sw-inst"] });
    });

    await user.click(screen.getByRole("button", { name: /^Rename studio/ }));
    const renameInput = screen.getByRole("textbox", { name: /^Rename studio/ });
    await user.clear(renameInput);
    await user.type(renameInput, "My result");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.getAllByText(/^Virtual: My result/).length).toBeGreaterThan(0),
    );
    await waitFor(() => {
      const renamed =
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.formulas;
      expect(renamed?.[0]?.name).toBe("My result");
    });

    await user.click(screen.getByRole("button", { name: "Edit My result formula" }));
    expect(screen.getByRole("button", { name: "Update result" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove My result" }));
    expect(screen.getByRole("button", { name: "Remove My result" })).toHaveTextContent("Remove?");
    await user.click(screen.getByRole("button", { name: "Remove My result" }));
    await waitFor(() => expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument());
    expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(screen.getAllByText(/^Virtual:/).length).toBeGreaterThan(0));

    await user.click(screen.getByRole("button", { name: "New layout" }));
    await waitFor(() => expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument());
    expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument();
  });

  it("moves terms between add and subtract with buttons and drag", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const picker = screen.getByLabelText("Choose a term");
    await user.selectOptions(picker, "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(picker, "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    const addZone = screen.getByTestId("subtract-zone-add");
    const subtractZone = screen.getByTestId("subtract-zone-subtract");

    await user.click(within(addZone).getByRole("button", { name: /^Move .* to Subtract$/ }));
    expect(
      within(addZone).queryByRole("button", { name: /^Move .* to Subtract$/ }),
    ).not.toBeInTheDocument();
    expect(within(subtractZone).getAllByRole("button", { name: /^Move .* to Add$/ })).toHaveLength(
      2,
    );

    const moveBack = within(subtractZone).getAllByRole("button", {
      name: /^Move .* to Add$/,
    })[0];
    await user.click(moveBack as HTMLElement);
    expect(
      within(addZone).getByRole("button", { name: /^Move .* to Subtract$/ }),
    ).toBeInTheDocument();

    const term = within(subtractZone).getByRole("button", { name: /^Move .* to Add$/ })
      .parentElement as HTMLElement;
    fireEvent.dragStart(term, {
      dataTransfer: { effectAllowed: "", setData: vi.fn() },
    });
    fireEvent.dragOver(addZone, {
      dataTransfer: { dropEffect: "", effectAllowed: "move" },
    });
    fireEvent.drop(addZone, {
      dataTransfer: { getData: () => "input-studio" },
    });
    expect(
      within(subtractZone).queryByRole("button", { name: /^Move .* to Add$/ }),
    ).not.toBeInTheDocument();
    expect(within(addZone).getAllByRole("button", { name: /^Move .* to Subtract$/ })).toHaveLength(
      2,
    );
  });

  it("restores saved formulas from the review state", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/workspaces/demo/tracks/1/instrumental");
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [],
              formulas: [
                { add: ["input-studio"], id: "f-stored", name: "Stored", subtract: ["sw-inst"] },
              ],
              layouts: [],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    expect(await screen.findByText("Stored")).toBeInTheDocument();
    expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument();
    const deleteButton = screen.getByRole("button", { name: "Delete formula Stored" });
    await user.click(deleteButton);
    expect(deleteButton).toHaveTextContent("Delete?");
    await user.click(deleteButton);
    await waitFor(() => expect(screen.queryByText("Stored")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.formulas,
      ).toEqual([]),
    );
  });

  it("reuses a saved formula instead of duplicating the same expression", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const picker = screen.getByLabelText("Choose a term");
    await user.selectOptions(picker, "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(picker, "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    await user.click(screen.getByRole("button", { name: "Create result" }));
    await waitFor(() => expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument());
    let originalId: string | undefined;
    await waitFor(() => {
      const stored = serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.formulas;
      originalId = stored?.[0]?.id;
      expect(originalId).toBeTruthy();
    });

    const virtualRow = document.querySelector<HTMLElement>("[data-testid^='track-row-virtual-']");
    expect(virtualRow).not.toBeNull();
    await user.click(within(virtualRow as HTMLElement).getByRole("button", { name: /^Remove / }));
    await user.click(within(virtualRow as HTMLElement).getByRole("button", { name: /^Remove / }));
    await waitFor(() => expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument());

    await user.selectOptions(picker, "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(picker, "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    await user.click(screen.getByRole("button", { name: "Create result" }));
    await waitFor(() => expect(screen.getAllByText(/^Virtual:/).length).toBeGreaterThan(0));
    expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument();
    await waitFor(() => {
      const storedAgain =
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.formulas ?? [];
      expect(storedAgain).toHaveLength(1);
      expect(storedAgain[0]?.id).toBe(originalId);
    });
  });

  it("locks the subtraction panel while computing and allows cancelling", async () => {
    const user = userEvent.setup();
    let resolveRequest: ((response: Response) => void) | null = null;
    const baseFetch = vi.fn(mockFetch);
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === "/api/subtractions") {
          return new Promise<Response>((resolve) => {
            resolveRequest = resolve;
          });
        }
        return baseFetch(input, init);
      }),
    );
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    await user.selectOptions(screen.getByLabelText("Choose a term"), "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(screen.getByLabelText("Choose a term"), "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    await user.click(screen.getByRole("button", { name: "Create result" }));

    expect(await screen.findByText("Computing...")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create result" })).toBeDisabled();
    expect(screen.getByLabelText("Choose a term")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Create result" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
    await act(async () => {
      resolveRequest?.(
        jsonResponse({
          audio_url: "/api/subtractions/sub-1/audio",
          channels: 2,
          duration_seconds: 2,
          id: "sub-1",
          sample_rate: 1000,
        }),
      );
      await Promise.resolve();
    });
    expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument();
  });

  it("shows subtraction errors in the panel without creating a virtual row", async () => {
    const user = userEvent.setup();
    subtractionFailure = "audio file not found: studio.flac";
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.selectOptions(screen.getByLabelText("Choose a term"), "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(screen.getByLabelText("Choose a term"), "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    await user.click(screen.getByRole("button", { name: "Create result" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("audio file not found: studio.flac");
    expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument();
    expect(screen.getByText("Saved formulas · 0")).toBeInTheDocument();
  });

  it("normalizes invalid track, variant and layout URLs", async () => {
    window.history.replaceState(null, "", "/workspaces/demo/tracks/9/not-a-variant/not-a-layout");
    render(<App />);

    expect(await screen.findByRole("navigation", { name: "Workspace phases" })).toBeInTheDocument();
    await waitFor(() =>
      expect(window.location.pathname).toBe(
        "/workspaces/demo/tracks/1/instrumental/studio-instrumentals",
      ),
    );
  });
});
