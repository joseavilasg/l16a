import { afterEach, describe, expect, it, vi } from "vitest";
import { errorDetail, fetchSourceAlbum, fetchSourceProviders, searchSourceCatalog } from "./review";

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
}

describe("source catalog API client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads providers and source albums from the catalog endpoints", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ providers: [] }))
      .mockResolvedValueOnce(
        jsonResponse({
          artist: "Artist",
          cover_url: "",
          id: "a1",
          provider: "tidal",
          quality: null,
          role: "studio",
          title: "Demo",
          tracks: [],
          url: "",
          variant: "STANDARD",
          year: 2026,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await fetchSourceProviders();
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/source-catalog/providers");

    const album = await fetchSourceAlbum("tidal", "a b", "STANDARD");
    expect(album.title).toBe("Demo");
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/source-catalog/albums/tidal/a%20b?variant=STANDARD",
    );
  });

  it("reports album detail errors from the backend", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "album not found" }), { status: 502 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchSourceAlbum("tidal", "a1", "STANDARD")).rejects.toThrow("album not found");
  });

  it("passes search options and reports request failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ providers: [], results: [] }))
      .mockResolvedValueOnce(new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    await searchSourceCatalog("Demo", {
      kind: "album",
      limit: 5,
      page: 2,
      providers: ["tidal", "amazon"],
      refresh: true,
    });
    const expectedQuery = new URLSearchParams({ query: "Demo" });
    expectedQuery.set("kind", "album");
    expectedQuery.set("providers", "tidal,amazon");
    expectedQuery.set("page", "2");
    expectedQuery.set("limit", "5");
    expectedQuery.set("refresh", "true");
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `/api/source-catalog/search?${expectedQuery.toString()}`,
    );
    await expect(searchSourceCatalog("Missing")).rejects.toThrow("Request failed (404)");
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/source-catalog/search?query=Missing&kind=album",
    );
  });

  it("extracts error details and falls back for non-JSON errors", async () => {
    const withDetail = new Response(JSON.stringify({ detail: "bad query" }), { status: 422 });
    const plain = new Response("server error", { status: 500 });
    const numericDetail = new Response(JSON.stringify({ detail: 42 }), { status: 400 });

    expect(await errorDetail(withDetail, "Failed")).toBe("bad query");
    expect(await errorDetail(plain, "Failed")).toBe("Failed (500)");
    expect(await errorDetail(numericDetail, "Failed")).toBe("Failed (400)");
  });
});
