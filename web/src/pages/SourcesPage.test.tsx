import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ReviewTrack,
  ReviewWorkspace,
  SourceAlbum,
  SourceAlbumTrack,
  SourceSearchCandidate,
  TrackSourceRole,
} from "../api/review";
import type { AlbumDetailRequest } from "../lib/sourceSearch";
import { SourcesPage } from "./SourcesPage";
import { WorkspaceContext, type WorkspacePageState } from "./useWorkspacePage";

function track(): ReviewTrack {
  return {
    album: "Demo",
    artist: "Artist",
    audiost_project: "01. Artist - Demo",
    cover: "cover.png",
    explicit: false,
    number: 1,
    sources: {},
    title: "Demo",
    versions: [],
    year: 2026,
  };
}

function workspaceState(): WorkspacePageState {
  const item = track();
  const workspace: ReviewWorkspace = { name: "Demo", slug: "demo", tracks: [item] };
  return {
    error: null,
    loading: false,
    selectedTrack: item,
    selectTrack: vi.fn(),
    updateWorkspace: vi.fn(),
    workspace,
    workspaceSlug: "demo",
  };
}

const providers = [
  {
    id: "tidal",
    name: "Tidal",
    quality: ["CD"],
    reason: "",
    roles: {},
    status: "ready",
    subscription: "TIDAL",
    variants: ["STANDARD", "DOLBY_ATMOS"],
  },
  {
    id: "amazon",
    name: "Amazon",
    quality: ["CD"],
    reason: "",
    roles: {},
    status: "ready",
    subscription: "UNLIMITED",
    variants: ["STANDARD", "DOLBY_ATMOS", "SONY_360RA"],
  },
  {
    id: "deezer",
    name: "Deezer",
    quality: ["MP3_128"],
    reason: "Free account: MP3_128 only",
    roles: {},
    status: "unavailable",
    subscription: "Free",
    variants: ["STANDARD"],
  },
];

function roleForVariant(variant: string): TrackSourceRole | null {
  if (variant === "STANDARD") {
    return "studio";
  }
  if (variant === "DOLBY_ATMOS") {
    return "atmos";
  }
  if (variant === "SONY_360RA") {
    return "360ra";
  }
  return null;
}

function albumResult(overrides: Partial<SourceSearchCandidate> = {}): SourceSearchCandidate {
  return {
    album: "",
    album_id: "",
    artists: ["Artist"],
    duration_ms: 0,
    explicit: false,
    id: "a1",
    isrc: "",
    kind: "album",
    provider: "tidal",
    quality: { bit_depth: 24, bitrate: 0, codec: "", format: "flac", sample_rate: 48 },
    role: "studio",
    title: "Demo",
    track_count: 1,
    track_number: 0,
    upc: "123456789012",
    url: "https://tidal.com/album/a1",
    variant: "STANDARD",
    ...overrides,
  };
}

function albumTrack(
  number: number,
  title: string,
  isrc: string,
  variant = "STANDARD",
  quality = { bit_depth: 24, bitrate: 0, codec: "", format: "flac", sample_rate: 48 },
): SourceAlbumTrack {
  return {
    artists: ["Artist"],
    disc: 1,
    duration_ms: 175000,
    explicit: false,
    id: `track-${number.toString()}-${variant}`,
    isrc,
    number,
    quality,
    role: roleForVariant(variant),
    title,
    url: `https://tidal.com/track/${number.toString()}`,
    variant,
  };
}

function albumDetail(
  provider: string,
  id: string,
  variant: string,
  tracks: SourceAlbumTrack[],
  overrides: Partial<SourceAlbum> = {},
): SourceAlbum {
  return {
    artist: "Artist",
    cover_url: "https://cover/demo.jpg",
    explicit: false,
    id,
    provider,
    quality: { bit_depth: 24, bitrate: 0, codec: "", format: "flac", sample_rate: 48 },
    role: roleForVariant(variant),
    title: "Demo",
    tracks,
    upc: "123456789012",
    url: `https://tidal.com/album/${id}`,
    variant,
    year: 2026,
    ...overrides,
  };
}

function detailKey(provider: string, id: string, variant: string): string {
  return `${provider}:${id}:${variant}`;
}

function albumRequestFromUrl(url: string): AlbumDetailRequest {
  const parsed = new URL(url, "http://localhost");
  const parts = parsed.pathname.split("/");
  return {
    id: decodeURIComponent(parts[5] ?? ""),
    provider: decodeURIComponent(parts[4] ?? ""),
    variant: parsed.searchParams.get("variant") ?? "",
  };
}

function albumDetailResponse(url: string, details: Record<string, SourceAlbum>): Response {
  const request = albumRequestFromUrl(url);
  const album = details[detailKey(request.provider, request.id, request.variant)];
  if (album) {
    return jsonResponse(album);
  }
  return new Response(JSON.stringify({ detail: "album not found" }), {
    headers: { "Content-Type": "application/json" },
    status: 502,
  });
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
}

function catalogFetchMock(
  searchResponse: () => Response | Promise<Response>,
  details: Record<string, SourceAlbum>,
) {
  return vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/source-catalog/search")) {
      return Promise.resolve(searchResponse());
    }
    if (url.startsWith("/api/source-catalog/albums/")) {
      return Promise.resolve(albumDetailResponse(url, details));
    }
    return Promise.reject(new Error(`Unexpected request: ${url}`));
  });
}

describe("SourcesPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("hides the page content while searching and shows the provider results after", async () => {
    const user = userEvent.setup();
    let resolveSearch: ((response: Response) => void) | undefined;
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail("tidal", "a1", "STANDARD", [
        albumTrack(1, "Demo", "USRC12345678"),
      ]),
    };
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/source-catalog/search")) {
        return new Promise<Response>((resolve) => {
          resolveSearch = resolve;
        });
      }
      if (url.startsWith("/api/source-catalog/albums/")) {
        return Promise.resolve(albumDetailResponse(url, details));
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Tidal ✓" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Workspace\s*1$/ })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Search"), "Demo");
    await user.click(screen.getByRole("button", { name: "Search" }));

    expect(screen.getByRole("button", { name: "Searching…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Results/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Workspace\s*1$/ })).toBeVisible();
    expect(screen.queryByText(/candidate/)).not.toBeInTheDocument();
    expect(screen.queryByText("Open a track to see its candidates.")).not.toBeInTheDocument();

    expect(resolveSearch).toBeDefined();
    resolveSearch?.(jsonResponse({ providers, results: [albumResult()] }));
    expect(await screen.findByRole("button", { name: /^Results/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tidal ✓" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Amazon ✓" })).toBeInTheDocument();
    expect(screen.getByTitle("Free account: MP3_128 only")).toHaveTextContent("Deezer ✕");
    expect(screen.getByRole("button", { name: /^Workspace\s*1$/ })).toBeInTheDocument();
  });

  it("shows search errors, retries and renders a release table", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail("tidal", "a1", "STANDARD", [
        albumTrack(1, "Demo", "USRC12345678"),
        albumTrack(0, "No number", "USRC00000002"),
      ]),
    };
    let searchCalls = 0;
    const fetchMock = catalogFetchMock(() => {
      searchCalls += 1;
      if (searchCalls === 1) {
        return new Response("failed", { status: 500 });
      }
      return jsonResponse({ providers, results: [albumResult()] });
    }, details);
    vi.stubGlobal("fetch", fetchMock);
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "Demo");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText(/Request failed/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: /^Results/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /2 tracks/ }));
    expect(await screen.findByRole("columnheader", { name: "#" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Track" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Studio" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Dolby Atmos" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "360RA" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Quality" })).not.toBeInTheDocument();
    expect(screen.queryByText("FLAC 24/48")).not.toBeInTheDocument();
    expect(screen.getAllByLabelText("Studio available")).toHaveLength(2);
    expect(screen.getAllByLabelText("Dolby Atmos missing")).toHaveLength(2);
    expect(screen.getAllByLabelText("360RA missing")).toHaveLength(2);
    expect(screen.getByText("in workspace")).toBeInTheDocument();
    expect(screen.getByLabelText("Include Demo")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add 1 track" })).toBeEnabled();
    expect(screen.getByText(/– means that format was not found/)).toBeInTheDocument();
    const selectAll = screen.getByLabelText("Select all");
    expect(selectAll).toBeChecked();
    await user.click(selectAll);
    expect(selectAll).not.toBeChecked();
    expect(screen.getByLabelText("Include No number")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Add 0 tracks" })).toBeDisabled();
    await user.click(selectAll);
    expect(selectAll).toBeChecked();
    expect(screen.getByLabelText("Include No number")).toBeChecked();
    expect(screen.getByRole("button", { name: "Add 1 track" })).toBeEnabled();
  });

  it("groups releases by UPC and tracks by ISRC across providers", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail("tidal", "a1", "STANDARD", [
        albumTrack(1, "Demo", "USRC12345678"),
      ]),
      [detailKey("tidal", "a1", "DOLBY_ATMOS")]: albumDetail("tidal", "a1", "DOLBY_ATMOS", [
        albumTrack(1, "Demo", "USRC12345678", "DOLBY_ATMOS"),
      ]),
      [detailKey("amazon", "B0ALBUM", "STANDARD")]: albumDetail("amazon", "B0ALBUM", "STANDARD", [
        albumTrack(1, "Demo", "USRC12345678"),
      ]),
      [detailKey("amazon", "B0ALBUM", "SONY_360RA")]: albumDetail(
        "amazon",
        "B0ALBUM",
        "SONY_360RA",
        [albumTrack(1, "Demo", "USRC12345678", "SONY_360RA")],
      ),
    };
    const fetchMock = catalogFetchMock(
      () =>
        jsonResponse({
          providers,
          results: [
            albumResult(),
            albumResult({ provider: "tidal", role: "atmos", variant: "DOLBY_ATMOS" }),
            albumResult({ id: "B0ALBUM", provider: "amazon", role: "studio" }),
            albumResult({
              id: "B0ALBUM",
              provider: "amazon",
              role: "360ra",
              variant: "SONY_360RA",
            }),
          ],
        }),
      details,
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "Demo");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("button", { name: /Tidal · Amazon/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Tidal · Amazon/ }));
    expect(await screen.findByRole("columnheader", { name: "#" })).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(screen.getByLabelText("Studio available")).toBeInTheDocument();
    expect(screen.getByLabelText("Dolby Atmos available")).toBeInTheDocument();
    expect(screen.getByLabelText("360RA available")).toBeInTheDocument();
  });

  it("separates releases whose UPC or ISRC sets do not match", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail("tidal", "a1", "STANDARD", [
        albumTrack(1, "Demo", "USRC12345678"),
      ]),
      [detailKey("amazon", "B0ALBUM", "STANDARD")]: albumDetail("amazon", "B0ALBUM", "STANDARD", [
        albumTrack(1, "Demo", "USRC99999999"),
      ]),
    };
    const fetchMock = catalogFetchMock(
      () =>
        jsonResponse({
          providers,
          results: [
            albumResult(),
            albumResult({
              id: "B0ALBUM",
              provider: "amazon",
              url: "https://music.amazon.com/albums/B0ALBUM",
            }),
          ],
        }),
      details,
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "Demo");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("button", { name: /^Results/ })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /1 track · 1 candidate/ })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /Tidal · Amazon/ })).not.toBeInTheDocument();
  });

  it("prefetches every visible release detail in parallel without blocking the list", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail(
        "tidal",
        "a1",
        "STANDARD",
        [albumTrack(1, "New track", "USRC12345678")],
        { title: "New Release" },
      ),
      [detailKey("tidal", "a1", "DOLBY_ATMOS")]: albumDetail(
        "tidal",
        "a1",
        "DOLBY_ATMOS",
        [albumTrack(1, "New track", "USRC12345678", "DOLBY_ATMOS")],
        { title: "New Release" },
      ),
      [detailKey("tidal", "a2", "STANDARD")]: albumDetail(
        "tidal",
        "a2",
        "STANDARD",
        [albumTrack(1, "Other track", "USRC00000002")],
        { title: "Second Release", upc: "999999999999" },
      ),
    };
    const albumRequests: string[] = [];
    const pendingResolvers = new Map<string, (response: Response) => void>();
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/source-catalog/search")) {
        return Promise.resolve(
          jsonResponse({
            providers,
            results: [
              albumResult({ title: "New Release" }),
              albumResult({
                role: "atmos",
                title: "New Release",
                variant: "DOLBY_ATMOS",
              }),
              albumResult({
                id: "a2",
                title: "Second Release",
                upc: "999999999999",
              }),
            ],
          }),
        );
      }
      if (url.startsWith("/api/source-catalog/albums/")) {
        const request = albumRequestFromUrl(url);
        const key = detailKey(request.provider, request.id, request.variant);
        albumRequests.push(key);
        return new Promise<Response>((resolve) => {
          pendingResolvers.set(key, resolve);
        });
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("button", { name: /^Results/ })).toBeInTheDocument();
    await waitFor(() =>
      expect([...albumRequests].sort()).toEqual([
        "tidal:a1:DOLBY_ATMOS",
        "tidal:a1:STANDARD",
        "tidal:a2:STANDARD",
      ]),
    );

    await user.click(screen.getByRole("button", { name: /New Release/ }));
    expect(screen.getByText("Loading release…")).toBeInTheDocument();
    pendingResolvers.get(detailKey("tidal", "a1", "STANDARD"))?.(
      jsonResponse(details[detailKey("tidal", "a1", "STANDARD")]),
    );
    pendingResolvers.get(detailKey("tidal", "a1", "DOLBY_ATMOS"))?.(
      jsonResponse(details[detailKey("tidal", "a1", "DOLBY_ATMOS")]),
    );
    expect(await screen.findByRole("columnheader", { name: "#" })).toBeInTheDocument();
    expect(screen.getByLabelText("Dolby Atmos available")).toBeInTheDocument();
    expect(albumRequests).toHaveLength(3);
  });

  it("shows release detail errors when an album lookup fails", async () => {
    const user = userEvent.setup();
    const fetchMock = catalogFetchMock(
      () =>
        jsonResponse({
          providers,
          results: [albumResult({ title: "New Release" })],
        }),
      {},
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: /1 track/ }));
    expect(await screen.findByText("album not found")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add 0 tracks" })).toBeDisabled();
  });

  it("adds selected tracks to the workspace visually and shows provider quality details", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail(
        "tidal",
        "a1",
        "STANDARD",
        [albumTrack(1, "New track", "USRC12345678")],
        { title: "New Release" },
      ),
      [detailKey("amazon", "B0ALBUM", "STANDARD")]: albumDetail(
        "amazon",
        "B0ALBUM",
        "STANDARD",
        [albumTrack(1, "New track", "USRC12345678")],
        { title: "New Release", url: "https://music.amazon.com/albums/B0ALBUM" },
      ),
      [detailKey("amazon", "B0ALBUM", "SONY_360RA")]: albumDetail(
        "amazon",
        "B0ALBUM",
        "SONY_360RA",
        [albumTrack(1, "New track", "USRC12345678", "SONY_360RA")],
        { title: "New Release", url: "https://music.amazon.com/albums/B0ALBUM" },
      ),
    };
    const fetchMock = catalogFetchMock(
      () =>
        jsonResponse({
          providers,
          results: [
            albumResult({ title: "New Release" }),
            albumResult({
              id: "B0ALBUM",
              provider: "amazon",
              title: "New Release",
              url: "https://music.amazon.com/albums/B0ALBUM",
            }),
            albumResult({
              id: "B0ALBUM",
              provider: "amazon",
              role: "360ra",
              title: "New Release",
              url: "https://music.amazon.com/albums/B0ALBUM",
              variant: "SONY_360RA",
            }),
          ],
        }),
      details,
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: /Tidal · Amazon/ }));
    expect(await screen.findByRole("button", { name: "Add 1 track" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Add 1 track" }));

    expect(screen.getByRole("heading", { name: "New track" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Workspace\s*2$/ })).toBeInTheDocument();
    const studioSection = screen.getByRole("heading", { name: "Studio" }).closest("section");
    expect(studioSection).not.toBeNull();
    expect(within(studioSection as HTMLElement).getByText("Suggested")).toBeInTheDocument();
    expect(within(studioSection as HTMLElement).getAllByText("FLAC 24/48").length).toBeGreaterThan(
      0,
    );
    const amazon = within(studioSection as HTMLElement).getByRole("radio", { name: /Amazon/ });
    await user.click(amazon);
    expect(await screen.findByText("Current: Amazon · track-1-STANDARD")).toBeInTheDocument();
  });

  it("removes a draft track from the workspace after confirmation", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail(
        "tidal",
        "a1",
        "STANDARD",
        [albumTrack(1, "New Track", "USRC12345678")],
        { title: "New Release" },
      ),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(
        () => jsonResponse({ providers, results: [albumResult({ title: "New Release" })] }),
        details,
      ),
    );
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: /Single · 1 track/ }));
    expect(await screen.findByRole("button", { name: "Add 1 track" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Add 1 track" }));
    expect(screen.getByRole("button", { name: /^Workspace\s*2$/ })).toBeInTheDocument();
    const remove = screen.getByRole("button", { name: "Remove New Track from workspace" });
    expect(remove).toHaveTextContent("×");
    await user.click(remove);
    expect(remove).toHaveTextContent("Remove?");
    await user.click(remove);
    expect(screen.getByRole("button", { name: /^Workspace\s*1$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open New Track" })).not.toBeInTheDocument();
  });

  it("filters results when a provider is toggled and reports empty searches", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail("tidal", "a1", "STANDARD", [
        albumTrack(1, "Demo", "USRC12345678"),
      ]),
    };
    let searchCalls = 0;
    const fetchMock = catalogFetchMock(() => {
      searchCalls += 1;
      return jsonResponse({
        providers,
        results: searchCalls === 1 ? [albumResult()] : [],
      });
    }, details);
    vi.stubGlobal("fetch", fetchMock);
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "Demo");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("button", { name: /^Results/ })).toBeInTheDocument();
    expect(screen.getByText(/1 candidate/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tidal ✓" }));
    expect(screen.queryByText(/1 candidate/)).not.toBeInTheDocument();
    expect(screen.getByText("No results for this search.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tidal off" }));
    expect(screen.getByText(/1 candidate/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("No results for this search.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.queryByRole("button", { name: "Tidal ✓" })).not.toBeInTheDocument();
  });

  it("refreshes draft candidates when another provider is enabled", async () => {
    const user = userEvent.setup();
    const searchProviders = [
      {
        ...providers[0],
        quality: ["CD"],
        status: "ready",
        subscription: "PREMIUM",
      },
      {
        ...providers[2],
        name: "Deezer",
        quality: ["CD"],
        reason: "",
        status: "ready",
        subscription: "Premium",
      },
    ];
    const details = {
      [detailKey("deezer", "dz1", "STANDARD")]: albumDetail(
        "deezer",
        "dz1",
        "STANDARD",
        [albumTrack(1, "New Track", "USRC12345678")],
        { title: "New Release" },
      ),
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail(
        "tidal",
        "a1",
        "STANDARD",
        [albumTrack(1, "New Track", "USRC12345678")],
        { title: "New Release" },
      ),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(
        () =>
          jsonResponse({
            providers: searchProviders,
            results: [
              albumResult({ id: "dz1", provider: "deezer", title: "New Release" }),
              albumResult({
                id: "a1",
                provider: "tidal",
                title: "New Release",
                url: "https://tidal.com/album/a1",
              }),
            ],
          }),
        details,
      ),
    );
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: "Tidal ✓" }));
    await user.click(await screen.findByRole("button", { name: /Single · 1 track/ }));
    await user.click(await screen.findByRole("button", { name: "Add 1 track" }));
    expect(await screen.findByRole("radio", { name: /Deezer/ })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Tidal/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Tidal off" }));
    expect(await screen.findByRole("radio", { name: /Tidal/ })).toBeInTheDocument();
  });

  it("shows Tidal Other versions as variants of one release", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "571916339", "STANDARD")]: albumDetail(
        "tidal",
        "571916339",
        "STANDARD",
        [albumTrack(1, "Tarantino", "USRC12345678")],
        { title: "PRESS PLAY", upc: "196874712672" },
      ),
      [detailKey("tidal", "572351861", "DOLBY_ATMOS")]: albumDetail(
        "tidal",
        "572351861",
        "DOLBY_ATMOS",
        [albumTrack(1, "Tarantino", "USRC12345678", "DOLBY_ATMOS")],
        { title: "PRESS PLAY", upc: "196874712689" },
      ),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(
        () =>
          jsonResponse({
            providers,
            results: [
              albumResult({
                id: "571916339",
                provider: "tidal",
                title: "PRESS PLAY",
                upc: "196874712672",
                variant: "STANDARD",
              }),
              albumResult({
                id: "572351861",
                provider: "tidal",
                role: "atmos",
                title: "PRESS PLAY",
                upc: "196874712689",
                variant: "DOLBY_ATMOS",
              }),
            ],
          }),
        details,
      ),
    );
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "press play lisa");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(
      await screen.findByRole("button", { name: /Single · 1 track · 2 candidates/ }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Single · 1 track · 2 candidates/ }));
    expect(await screen.findByLabelText("Studio available")).toBeInTheDocument();
    expect(screen.getByLabelText("Dolby Atmos available")).toBeInTheDocument();
  });

  it("does not mark a clean release as in workspace when the explicit edition is added", async () => {
    const user = userEvent.setup();
    const item = { ...track(), explicit: true, isrc: "USRC12345678", title: "New Track" };
    const state: WorkspacePageState = {
      error: null,
      loading: false,
      selectedTrack: item,
      selectTrack: vi.fn(),
      updateWorkspace: vi.fn(),
      workspace: { name: "Demo", slug: "demo", tracks: [item] },
      workspaceSlug: "demo",
    };
    const details = {
      [detailKey("tidal", "explicit", "STANDARD")]: albumDetail(
        "tidal",
        "explicit",
        "STANDARD",
        [{ ...albumTrack(1, "New Track", "USRC12345678"), explicit: true }],
        { explicit: true, title: "New Release" },
      ),
      [detailKey("tidal", "clean", "STANDARD")]: albumDetail(
        "tidal",
        "clean",
        "STANDARD",
        [{ ...albumTrack(1, "New Track", "USRC12345678"), explicit: false }],
        { explicit: false, title: "New Release" },
      ),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(
        () =>
          jsonResponse({
            providers,
            results: [
              albumResult({ explicit: true, id: "explicit", title: "New Release" }),
              albumResult({ explicit: false, id: "clean", title: "New Release" }),
            ],
          }),
        details,
      ),
    );
    render(
      <WorkspaceContext.Provider value={state}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect((await screen.findAllByRole("button", { name: /New Release/ })).length).toBe(2);
    const releaseButtons = screen.getAllByRole("button", { name: /New Release/ });
    const explicitButton = releaseButtons.find(
      (button) => within(button).queryByLabelText("Explicit") !== null,
    );
    const cleanButton = releaseButtons.find(
      (button) => within(button).queryByLabelText("Explicit") === null,
    );
    expect(explicitButton).toBeDefined();
    expect(cleanButton).toBeDefined();
    await user.click(cleanButton as HTMLElement);
    expect(await screen.findByRole("columnheader", { name: "#" })).toBeInTheDocument();
    expect(screen.queryByText("in workspace")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Include New Track")).toBeEnabled();
    await user.click(explicitButton as HTMLElement);
    expect(await screen.findByText("in workspace")).toBeInTheDocument();
  });

  it("completes a missing Atmos role on an existing workspace track", async () => {
    const user = userEvent.setup();
    const existing = {
      ...track(),
      album: "New Release",
      artist: "Army",
      explicit: false,
      isrc: "KRA402100098",
      sources: { studio: { id: "studio-1", isrc: "KRA402100098", provider: "tidal" } },
      title: "New Track",
    };
    const state: WorkspacePageState = {
      error: null,
      loading: false,
      selectedTrack: existing,
      selectTrack: vi.fn(),
      updateWorkspace: vi.fn(),
      workspace: { name: "Demo", slug: "demo", tracks: [existing] },
      workspaceSlug: "demo",
    };
    const details = {
      [detailKey("tidal", "atmos-1", "DOLBY_ATMOS")]: albumDetail(
        "tidal",
        "atmos-1",
        "DOLBY_ATMOS",
        [
          {
            ...albumTrack(1, "New Track", "KRA402100117", "DOLBY_ATMOS"),
            artists: ["Army"],
            duration_ms: 175000,
            explicit: false,
          },
        ],
        { artist: "Army", explicit: false, title: "New Release" },
      ),
    };
    const baseFetch = catalogFetchMock(
      () =>
        jsonResponse({
          providers,
          results: [
            albumResult({
              artists: ["Army"],
              id: "atmos-1",
              role: "atmos",
              title: "New Release",
              variant: "DOLBY_ATMOS",
            }),
          ],
        }),
      details,
    );
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input).includes("/sources")) {
        return Promise.resolve(
          jsonResponse({
            name: "Demo",
            slug: "demo",
            tracks: [
              {
                ...existing,
                sources: {
                  atmos: { id: "atmos-1", isrc: "KRA402100117", provider: "tidal" },
                  studio: { id: "studio-1", isrc: "KRA402100098", provider: "tidal" },
                },
              },
            ],
          }),
        );
      }
      return baseFetch(input);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <WorkspaceContext.Provider value={state}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect((await screen.findAllByRole("img", { name: "Dolby Atmos" })).length).toBeGreaterThan(0);
    await user.click(await screen.findByRole("button", { name: /New Release/ }));
    expect(await screen.findByText("Match suggestion")).toBeInTheDocument();
    const include = screen.getByLabelText("Include New Track");
    expect(include).not.toBeChecked();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    await user.click(include);
    expect(await screen.findByRole("radiogroup")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Merge into existing track" })).toBeChecked();
    expect(await screen.findByRole("button", { name: "Add 1 to workspace" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Add 1 to workspace" }));
    await waitFor(() => {
      const putCall = fetchMock.mock.calls.find(([input]) => String(input).includes("/sources"));
      expect(putCall).toBeDefined();
    });
  });

  it("renders cover, release metadata, combined providers and album links", async () => {
    const user = userEvent.setup();
    const tracks = Array.from({ length: 6 }, (_, index) =>
      albumTrack(index + 1, `Track ${index + 1}`, `USRC0000000${index.toString()}`),
    );
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail("tidal", "a1", "STANDARD", tracks, {
        artist: "LISA",
        cover_url: "https://cover/lisa.jpg",
        url: "https://tidal.com/album/a1",
      }),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(
        () =>
          jsonResponse({
            providers,
            results: [albumResult({ artists: ["LISA"], title: "PRESS PLAY" })],
          }),
        details,
      ),
    );
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "PRESS PLAY");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("img", { name: "PRESS PLAY cover" })).toBeInTheDocument();
    expect(screen.getByText(/LISA · EP · 6 tracks · 1 candidate/)).toBeInTheDocument();
    const release = screen.getByRole("button", { name: /PRESS PLAY/ });
    await user.click(release);
    expect(await screen.findByRole("columnheader", { name: "#" })).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: "PRESS PLAY cover" })).toHaveLength(2);
    expect(screen.getByText("LISA")).toBeInTheDocument();
    expect(screen.getByText(/EP · 2026 · 6 tracks/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open Tidal album" });
    expect(link).toHaveAttribute("href", "https://tidal.com/album/a1");
  });

  it("keeps the panel available when the workspace is empty", async () => {
    const user = userEvent.setup();
    const emptyState: WorkspacePageState = {
      error: null,
      loading: false,
      selectedTrack: null,
      selectTrack: vi.fn(),
      updateWorkspace: vi.fn(),
      workspace: { name: "Empty", slug: "empty", tracks: [] },
      workspaceSlug: "empty",
    };
    render(
      <WorkspaceContext.Provider value={emptyState}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    expect(
      screen.getByRole("separator", { name: "Resize workspace and results panel" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Workspace\s*0$/ })).toBeInTheDocument();
    expect(screen.getByText("Search to see results.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Toggle workspace and results panel" }));
    expect(
      screen.queryByRole("separator", { name: "Resize workspace and results panel" }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(window, { code: "KeyB", ctrlKey: true, key: "b" });
    expect(
      screen.getByRole("separator", { name: "Resize workspace and results panel" }),
    ).toBeInTheDocument();
  });

  it("toggles, resizes and persists the workspace and results panel", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail("tidal", "a1", "STANDARD", [
        albumTrack(1, "Demo", "USRC12345678"),
      ]),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(() => jsonResponse({ providers, results: [albumResult()] }), details),
    );
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    expect(screen.getByText("Search to see results.")).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Toggle workspace and results panel" });
    await user.click(toggle);
    expect(
      screen.queryByRole("separator", { name: "Resize workspace and results panel" }),
    ).not.toBeInTheDocument();
    expect(window.localStorage.getItem("l16a.sources.panel")).toBe("false");
    await user.click(toggle);
    expect(window.localStorage.getItem("l16a.sources.panel")).toBe("true");

    fireEvent.keyDown(window, { code: "KeyB", ctrlKey: true, key: "b" });
    expect(window.localStorage.getItem("l16a.sources.panel")).toBe("false");
    fireEvent.keyDown(window, { code: "KeyB", ctrlKey: true, key: "b" });
    expect(window.localStorage.getItem("l16a.sources.panel")).toBe("true");

    const widthSeparator = screen.getByRole("separator", {
      name: "Resize workspace and results panel",
    });
    fireEvent.keyDown(widthSeparator, { key: "ArrowRight" });
    expect(widthSeparator).toHaveAttribute("aria-valuenow", "400");
    fireEvent.doubleClick(widthSeparator);
    expect(widthSeparator).toHaveAttribute("aria-valuenow", "380");

    const splitSeparator = screen.getByRole("separator", { name: "Resize workspace and results" });
    fireEvent.keyDown(splitSeparator, { key: "ArrowDown" });
    expect(splitSeparator).toHaveAttribute("aria-valuenow", "55");
    fireEvent.doubleClick(splitSeparator);
    expect(splitSeparator).toHaveAttribute("aria-valuenow", "50");

    const resultsHeader = screen.getByRole("button", { name: /^Results/ });
    await user.click(resultsHeader);
    expect(screen.getByText("Search to see results.")).not.toBeVisible();
    await user.click(resultsHeader);
    expect(screen.getByText("Search to see results.")).toBeVisible();
  });

  it("treats a suggestion with no missing roles as already in workspace", async () => {
    const user = userEvent.setup();
    const existing = {
      ...track(),
      album: "New Release",
      artist: "Army",
      isrc: "KRA402100098",
      sources: {
        atmos: { id: "atmos-old", isrc: "KRA402100099", provider: "tidal" },
        sony_360ra: { id: "ra-1", isrc: "KRA402100098", provider: "amazon" },
        studio: { id: "studio-1", isrc: "KRA402100098", provider: "tidal" },
      },
      title: "New Track",
    };
    const state: WorkspacePageState = {
      error: null,
      loading: false,
      selectedTrack: existing,
      selectTrack: vi.fn(),
      updateWorkspace: vi.fn(),
      workspace: { name: "Demo", slug: "demo", tracks: [existing] },
      workspaceSlug: "demo",
    };
    const details = {
      [detailKey("tidal", "atmos-1", "DOLBY_ATMOS")]: albumDetail(
        "tidal",
        "atmos-1",
        "DOLBY_ATMOS",
        [
          {
            ...albumTrack(1, "New Track", "KRA402100117", "DOLBY_ATMOS"),
            artists: ["Army"],
            explicit: false,
          },
        ],
        { artist: "Army", explicit: false, title: "New Release" },
      ),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(
        () =>
          jsonResponse({
            providers,
            results: [
              albumResult({
                artists: ["Army"],
                id: "atmos-1",
                role: "atmos",
                title: "New Release",
                variant: "DOLBY_ATMOS",
              }),
            ],
          }),
        details,
      ),
    );
    render(
      <WorkspaceContext.Provider value={state}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: /New Release/ }));
    expect(await screen.findByText("in workspace")).toBeInTheDocument();
    expect(screen.queryByText("Match suggestion")).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Include New Track")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add 0 tracks" })).toBeDisabled();
  });

  it("toggles a suggestion between an existing track and a new track", async () => {
    const user = userEvent.setup();
    const existing = {
      ...track(),
      album: "New Release",
      artist: "Army",
      isrc: "KRA402100098",
      sources: { studio: { id: "studio-1", isrc: "KRA402100098", provider: "tidal" } },
      title: "New Track",
    };
    const state: WorkspacePageState = {
      error: null,
      loading: false,
      selectedTrack: existing,
      selectTrack: vi.fn(),
      updateWorkspace: vi.fn(),
      workspace: { name: "Demo", slug: "demo", tracks: [existing] },
      workspaceSlug: "demo",
    };
    const details = {
      [detailKey("tidal", "atmos-1", "DOLBY_ATMOS")]: albumDetail(
        "tidal",
        "atmos-1",
        "DOLBY_ATMOS",
        [
          {
            ...albumTrack(1, "New Track", "KRA402100117", "DOLBY_ATMOS"),
            artists: ["Army"],
            explicit: false,
          },
        ],
        { artist: "Army", explicit: false, title: "New Release" },
      ),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(
        () =>
          jsonResponse({
            providers,
            results: [
              albumResult({
                artists: ["Army"],
                id: "atmos-1",
                role: "atmos",
                title: "New Release",
                variant: "DOLBY_ATMOS",
              }),
            ],
          }),
        details,
      ),
    );
    render(
      <WorkspaceContext.Provider value={state}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: /New Release/ }));
    const include = await screen.findByLabelText("Include New Track");
    expect(include).not.toBeChecked();
    await user.click(include);
    expect(await screen.findByRole("radiogroup")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Add 1 to workspace" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: "Merge into existing track" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Create new track" }));
    expect(await screen.findByRole("button", { name: "Add 1 track" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: "Create new track" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Merge into existing track" }));
    expect(await screen.findByRole("button", { name: "Add 1 to workspace" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: "Merge into existing track" })).toBeChecked();
  });

  it("shows candidates for every saved role from separate provider editions", async () => {
    const user = userEvent.setup();
    const existing = {
      ...track(),
      album: "New Release",
      artist: "LISA",
      explicit: true,
      sources: {
        atmos: { id: "atmos-1", isrc: "KRA402100117", provider: "tidal" },
        studio: { id: "std-1", isrc: "KRA402100098", provider: "tidal" },
      },
      title: "New Track",
    };
    const state: WorkspacePageState = {
      error: null,
      loading: false,
      selectedTrack: existing,
      selectTrack: vi.fn(),
      updateWorkspace: vi.fn(),
      workspace: { name: "Demo", slug: "demo", tracks: [existing] },
      workspaceSlug: "demo",
    };
    const details = {
      [detailKey("tidal", "atmos-1", "DOLBY_ATMOS")]: albumDetail(
        "tidal",
        "atmos-1",
        "DOLBY_ATMOS",
        [
          {
            ...albumTrack(1, "New Track", "KRA402100117", "DOLBY_ATMOS"),
            artists: ["LISA"],
            explicit: true,
          },
        ],
        { artist: "LISA", explicit: true, title: "New Release" },
      ),
      [detailKey("tidal", "std-1", "STANDARD")]: albumDetail(
        "tidal",
        "std-1",
        "STANDARD",
        [
          {
            ...albumTrack(1, "New Track", "KRA402100098", "STANDARD"),
            artists: ["LISA"],
            explicit: true,
          },
        ],
        { artist: "LISA", explicit: true, title: "New Release" },
      ),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(
        () =>
          jsonResponse({
            providers,
            results: [
              albumResult({
                artists: ["LISA"],
                explicit: true,
                id: "std-1",
                role: "studio",
                title: "New Release",
              }),
              albumResult({
                artists: ["LISA"],
                explicit: true,
                id: "atmos-1",
                role: "atmos",
                title: "New Release",
                variant: "DOLBY_ATMOS",
              }),
            ],
          }),
        details,
      ),
    );
    render(
      <WorkspaceContext.Provider value={state}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "New Release");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect((await screen.findAllByText(/STANDARD/)).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(/DOLBY_ATMOS/)).length).toBeGreaterThan(0);
  });

  it("marks explicit releases and tracks in the results and release table", async () => {
    const user = userEvent.setup();
    const details = {
      [detailKey("tidal", "a1", "STANDARD")]: albumDetail(
        "tidal",
        "a1",
        "STANDARD",
        [{ ...albumTrack(1, "Demo", "USRC12345678"), explicit: true }],
        { explicit: true },
      ),
    };
    vi.stubGlobal(
      "fetch",
      catalogFetchMock(
        () => jsonResponse({ providers, results: [albumResult({ explicit: true })] }),
        details,
      ),
    );
    render(
      <WorkspaceContext.Provider value={workspaceState()}>
        <SourcesPage />
      </WorkspaceContext.Provider>,
    );

    await user.type(screen.getByLabelText("Search"), "Demo");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("button", { name: /Single · 1 track/ })).toBeInTheDocument();
    expect(screen.getAllByLabelText("Explicit")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: /Single · 1 track/ }));
    expect(await screen.findByRole("columnheader", { name: "#" })).toBeInTheDocument();
    expect(screen.getAllByLabelText("Explicit")).toHaveLength(3);
  });
});
