import { describe, expect, it } from "vitest";
import type { SourceAlbum, SourceAlbumTrack, SourceSearchCandidate } from "../api/review";
import {
  albumDetailKey,
  buildReleaseTrackGroups,
  collectProviderAlbums,
  groupAlbumReleases,
  groupingDetailRequests,
  preferredVariant,
  recommendedSources,
  releaseDetailRequests,
  sortCandidatesForRole,
} from "./sourceSearch";

function albumCandidate(overrides: Partial<SourceSearchCandidate> = {}): SourceSearchCandidate {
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
    track_count: 2,
    track_number: 0,
    upc: "123456789012",
    url: "https://tidal.com/album/a1",
    variant: "STANDARD",
    ...overrides,
  };
}

function track(
  number: number,
  title: string,
  isrc: string,
  variant = "STANDARD",
): SourceAlbumTrack {
  return {
    artists: ["Artist"],
    disc: 1,
    duration_ms: 175000,
    explicit: false,
    id: `t-${number.toString()}-${variant}`,
    isrc,
    number,
    quality: null,
    role: null,
    title,
    url: "",
    variant,
  };
}

function detail(
  provider: string,
  id: string,
  variant: string,
  tracks: SourceAlbumTrack[],
  overrides: Partial<SourceAlbum> = {},
): SourceAlbum {
  return {
    artist: "Artist",
    cover_url: "",
    explicit: false,
    id,
    provider,
    quality: null,
    role: null,
    title: "Demo",
    tracks,
    upc: "123456789012",
    url: "",
    variant,
    year: 2026,
    ...overrides,
  };
}

describe("sourceSearch helpers", () => {
  it("merges same-provider audio editions with different UPC but same tracklist", () => {
    const albums = collectProviderAlbums([
      albumCandidate({
        explicit: false,
        id: "571916339",
        provider: "tidal",
        role: "studio",
        title: "PRESS PLAY",
        upc: "196874712672",
        variant: "STANDARD",
      }),
      albumCandidate({
        explicit: false,
        id: "572351861",
        provider: "tidal",
        role: "atmos",
        title: "PRESS PLAY",
        upc: "196874712689",
        variant: "DOLBY_ATMOS",
      }),
    ]);
    const details = {
      [albumDetailKey({ id: "571916339", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "571916339",
        "STANDARD",
        [track(1, "Tarantino", "USRC12345678")],
        { title: "PRESS PLAY", upc: "196874712672" },
      ),
      [albumDetailKey({ id: "572351861", provider: "tidal", variant: "DOLBY_ATMOS" })]: detail(
        "tidal",
        "572351861",
        "DOLBY_ATMOS",
        [track(1, "Tarantino", "USRC12345678")],
        { title: "PRESS PLAY", upc: "196874712689" },
      ),
    };

    const groups = groupAlbumReleases(albums, details);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.providers).toEqual(["tidal"]);
    expect(groups[0]?.albums).toHaveLength(2);
  });

  it("separates explicit and clean releases with the same identity", () => {
    const explicitCandidate = albumCandidate({
      explicit: true,
      id: "explicit",
      provider: "deezer",
      upc: "123456789012",
    });
    const cleanCandidate = albumCandidate({
      explicit: false,
      id: "clean",
      provider: "deezer",
      upc: "123456789012",
    });
    const details = {
      [albumDetailKey({ id: "clean", provider: "deezer", variant: "STANDARD" })]: detail(
        "deezer",
        "clean",
        "STANDARD",
        [track(1, "SaWaDiKa", "USRC12345678")],
        { explicit: false },
      ),
      [albumDetailKey({ id: "explicit", provider: "deezer", variant: "STANDARD" })]: detail(
        "deezer",
        "explicit",
        "STANDARD",
        [track(1, "SaWaDiKa", "USRC12345678")],
        { explicit: true },
      ),
    };
    const groups = groupAlbumReleases(
      collectProviderAlbums([explicitCandidate, cleanCandidate]),
      details,
    );
    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.explicit)).toEqual([true, false]);
    expect(groups.every((group) => group.albums.length === 1)).toBe(true);
  });

  it("collects album candidates per provider and merges variants", () => {
    const albums = collectProviderAlbums([
      albumCandidate(),
      albumCandidate({ provider: "amazon", role: "360ra", upc: "", variant: "SONY_360RA" }),
      albumCandidate({ provider: "amazon", role: "360ra", upc: "", variant: "SONY_360RA" }),
      albumCandidate({ album: "Ignored", kind: "track", title: "Track" }),
    ]);

    expect(albums).toHaveLength(2);
    expect(albums[0]?.variants).toHaveLength(1);
    expect(albums[1]?.variants).toHaveLength(1);
    expect(albums[1]?.upc).toBe("");
    expect(preferredVariant(albums[0] as never)).toBe("STANDARD");
    expect(preferredVariant(albums[1] as never)).toBe("SONY_360RA");

    const filled = collectProviderAlbums([
      albumCandidate({ artists: [], provider: "deezer", upc: "" }),
      albumCandidate({
        artists: ["Later"],
        provider: "deezer",
        role: "atmos",
        upc: "555",
        variant: "DOLBY_ATMOS",
      }),
    ]);
    expect(filled[0]?.artist).toBe("Later");
    expect(filled[0]?.upc).toBe("555");
    expect(filled[0]?.variants).toHaveLength(2);
  });

  it("requests details only for clusters that might merge", () => {
    const single = collectProviderAlbums([albumCandidate()]);
    expect(groupingDetailRequests(single)).toEqual([]);
    const clustered = collectProviderAlbums([
      albumCandidate(),
      albumCandidate({ id: "B0ALBUM", provider: "amazon" }),
    ]);
    expect(groupingDetailRequests(clustered)).toEqual([
      { id: "a1", provider: "tidal", variant: "STANDARD" },
      { id: "B0ALBUM", provider: "amazon", variant: "STANDARD" },
    ]);
  });

  it("groups releases by UPC, track count and ISRC set and splits mismatches", () => {
    const albums = collectProviderAlbums([
      albumCandidate(),
      albumCandidate({ id: "B0ALBUM", provider: "amazon" }),
      albumCandidate({ artists: ["Other"], id: "d1", provider: "deezer", title: "Other" }),
    ]);
    const details = {
      [albumDetailKey({ id: "a1", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "a1",
        "STANDARD",
        [track(1, "One", "ISRC1"), track(2, "Two", "ISRC2")],
      ),
      [albumDetailKey({ id: "B0ALBUM", provider: "amazon", variant: "STANDARD" })]: detail(
        "amazon",
        "B0ALBUM",
        "STANDARD",
        [track(1, "One", "ISRC1"), track(2, "Two", "ISRC2")],
        { upc: "" },
      ),
      [albumDetailKey({ id: "d1", provider: "deezer", variant: "STANDARD" })]: detail(
        "deezer",
        "d1",
        "STANDARD",
        [track(1, "One", "ISRC1")],
        { title: "Other", upc: "999" },
      ),
    };

    const groups = groupAlbumReleases(albums, details);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.providers).toEqual(["tidal", "amazon"]);
    expect(groups[0]?.trackCount).toBe(2);
    expect(groups[0]?.upc).toBe("123456789012");
    expect(groups[1]?.providers).toEqual(["deezer"]);

    const noDetails = groupAlbumReleases(albums, {});
    expect(noDetails).toHaveLength(3);
    expect(noDetails.every((group) => group.upc === "")).toBe(true);

    const emptyUPC = { ...details };
    for (const key of Object.keys(emptyUPC)) {
      emptyUPC[key as keyof typeof emptyUPC] = detail(
        key.split(":")[0] ?? "tidal",
        key.split(":")[1] ?? "a1",
        "STANDARD",
        [track(1, "One", "ISRC1"), track(2, "Two", "ISRC2")],
        { upc: "" },
      );
    }
    expect(groupAlbumReleases(albums.slice(0, 2), emptyUPC)).toHaveLength(1);

    const emptyTracks = {
      [albumDetailKey({ id: "a1", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "a1",
        "STANDARD",
        [],
      ),
    };
    expect(groupAlbumReleases(albums.slice(0, 1), emptyTracks)[0]?.trackCount).toBe(2);

    const conflictingUPC = {
      ...details,
      [albumDetailKey({ id: "B0ALBUM", provider: "amazon", variant: "STANDARD" })]: detail(
        "amazon",
        "B0ALBUM",
        "STANDARD",
        [track(1, "One", "ISRC1"), track(2, "Two", "ISRC2")],
        { upc: "999999999999" },
      ),
    };
    expect(groupAlbumReleases(albums, conflictingUPC)).toHaveLength(2);

    const differentISRC = {
      ...details,
      [albumDetailKey({ id: "B0ALBUM", provider: "amazon", variant: "STANDARD" })]: detail(
        "amazon",
        "B0ALBUM",
        "STANDARD",
        [track(1, "One", "ISRC1"), track(2, "Two", "ISRC9")],
      ),
    };
    expect(groupAlbumReleases(albums, differentISRC)).toHaveLength(3);
  });

  it("builds deduplicated track rows for a release and lists detail requests", () => {
    const albums = collectProviderAlbums([
      albumCandidate(),
      albumCandidate({ provider: "tidal", role: "atmos", variant: "DOLBY_ATMOS" }),
      albumCandidate({ id: "B0ALBUM", provider: "amazon" }),
    ]);
    const details = {
      [albumDetailKey({ id: "a1", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "a1",
        "STANDARD",
        [track(2, "Two", ""), track(1, "One", "ISRC1")],
      ),
      [albumDetailKey({ id: "a1", provider: "tidal", variant: "DOLBY_ATMOS" })]: detail(
        "tidal",
        "a1",
        "DOLBY_ATMOS",
        [track(1, "One", "ISRC1", "DOLBY_ATMOS")],
      ),
      [albumDetailKey({ id: "B0ALBUM", provider: "amazon", variant: "STANDARD" })]: detail(
        "amazon",
        "B0ALBUM",
        "STANDARD",
        [track(1, "One", "ISRC1"), track(2, "Two", "")],
      ),
    };
    const [group] = groupAlbumReleases(albums, details);
    expect(group).toBeDefined();
    if (!group) {
      return;
    }
    expect(releaseDetailRequests(group)).toHaveLength(3);

    const rows = buildReleaseTrackGroups(group, details);
    expect(rows.map((row) => row.title)).toEqual(["One", "Two"]);
    const one = rows[0];
    expect(one?.roles.has("studio")).toBe(true);
    expect(one?.roles.has("atmos")).toBe(true);
    expect(one?.candidates).toHaveLength(3);
    expect(rows[1]?.key).toContain("fallback:2:");
  });

  it("handles missing details, unknown variants and empty artists", () => {
    const providerAlbum = {
      artist: "",
      explicit: false,
      id: "a1",
      key: "unknown:a1",
      provider: "unknown",
      title: "Demo",
      trackCount: 1,
      upc: "",
      variants: [
        albumCandidate({
          kind: "album",
          provider: "unknown",
          quality: null,
          role: null,
          variant: "OTHER",
        }),
      ],
    };
    const group = {
      album: "Demo",
      albums: [
        providerAlbum,
        {
          ...providerAlbum,
          id: "missing",
          key: "unknown:missing",
          variants: [albumCandidate({ id: "missing", kind: "album", provider: "unknown" })],
        },
      ],
      artist: "",
      explicit: false,
      key: "group:unknown",
      providers: ["unknown"],
      trackCount: 1,
      upc: "",
    };
    const details = {
      [albumDetailKey({ id: "a1", provider: "unknown", variant: "OTHER" })]: detail(
        "unknown",
        "a1",
        "OTHER",
        [
          {
            ...track(0, "Empty", "ISRC1", "OTHER"),
            artists: [],
            quality: null,
            role: null,
          },
          { ...track(2, "Empty", "ISRC1", "OTHER"), artists: ["Later"], quality: null, role: null },
        ],
        { upc: "" },
      ),
    };

    const rows = buildReleaseTrackGroups(group, details);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.trackNumber).toBe(2);
    expect(rows[0]?.artists).toEqual(["Later"]);
    expect(rows[0]?.roles.size).toBe(0);
    expect(
      sortCandidatesForRole(
        [{ ...albumCandidate(), kind: "track", provider: "unknown" }],
        "studio",
      ),
    ).toHaveLength(1);
  });

  it("merges releases with matching ISRCs even when UPCs differ", () => {
    const albums = collectProviderAlbums([
      albumCandidate({ id: "deezer-1", provider: "deezer", title: "LALISA", upc: "191222006328" }),
      albumCandidate({
        id: "tidal-std",
        provider: "tidal",
        title: "LALISA",
        upc: "00191222006342",
      }),
      albumCandidate({
        id: "tidal-atmos",
        provider: "tidal",
        role: "atmos",
        title: "LALISA",
        upc: "00191222006458",
        variant: "DOLBY_ATMOS",
      }),
    ]);
    const details = {
      [albumDetailKey({ id: "deezer-1", provider: "deezer", variant: "STANDARD" })]: detail(
        "deezer",
        "deezer-1",
        "STANDARD",
        [track(1, "LALISA", "KRA402100098"), track(2, "MONEY", "KRA402100099")],
        { title: "LALISA", upc: "191222006328" },
      ),
      [albumDetailKey({ id: "tidal-std", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "tidal-std",
        "STANDARD",
        [track(1, "LALISA", "KRA402100098"), track(2, "MONEY", "KRA402100099")],
        { title: "LALISA", upc: "00191222006342" },
      ),
      [albumDetailKey({ id: "tidal-atmos", provider: "tidal", variant: "DOLBY_ATMOS" })]: detail(
        "tidal",
        "tidal-atmos",
        "DOLBY_ATMOS",
        [
          track(1, "LALISA", "KRA402100117", "DOLBY_ATMOS"),
          track(2, "MONEY", "KRA402100118", "DOLBY_ATMOS"),
        ],
        { title: "LALISA", upc: "00191222006458" },
      ),
    };

    const groups = groupAlbumReleases(albums, details);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.providers).toEqual(["deezer", "tidal"]);
    expect(groups[1]?.providers).toEqual(["tidal"]);
  });

  it("keeps matching clusters together and ranks exact search matches first", () => {
    const albums = collectProviderAlbums([
      albumCandidate({
        artists: ["LISA"],
        id: "deezer-lalisa",
        provider: "deezer",
        title: "LALISA",
        upc: "191222006328",
      }),
      albumCandidate({
        artists: ["ROCKVAGANZA"],
        id: "deezer-rock",
        provider: "deezer",
        title: "Lisa Lalisa",
        upc: "",
      }),
      albumCandidate({
        artists: ["LISA"],
        id: "tidal-lalisa",
        provider: "tidal",
        title: "LALISA",
        upc: "00191222006342",
      }),
      albumCandidate({
        artists: ["LISA"],
        id: "tidal-atmos",
        provider: "tidal",
        role: "atmos",
        title: "LALISA",
        upc: "00191222006458",
        variant: "DOLBY_ATMOS",
      }),
      albumCandidate({
        artists: ["LISA"],
        id: "amazon-lalisa",
        provider: "amazon",
        title: "LALISA",
        upc: "",
      }),
    ]);
    const details = {
      [albumDetailKey({ id: "deezer-lalisa", provider: "deezer", variant: "STANDARD" })]: detail(
        "deezer",
        "deezer-lalisa",
        "STANDARD",
        [track(1, "LALISA", "KRA402100098"), track(2, "MONEY", "KRA402100099")],
        { title: "LALISA", upc: "191222006328" },
      ),
      [albumDetailKey({ id: "tidal-lalisa", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "tidal-lalisa",
        "STANDARD",
        [track(1, "LALISA", "KRA402100098"), track(2, "MONEY", "KRA402100099")],
        { title: "LALISA", upc: "00191222006342" },
      ),
      [albumDetailKey({ id: "tidal-atmos", provider: "tidal", variant: "DOLBY_ATMOS" })]: detail(
        "tidal",
        "tidal-atmos",
        "DOLBY_ATMOS",
        [
          track(1, "LALISA", "KRA402100117", "DOLBY_ATMOS"),
          track(2, "MONEY", "KRA402100118", "DOLBY_ATMOS"),
        ],
        { title: "LALISA", upc: "00191222006458" },
      ),
      [albumDetailKey({ id: "amazon-lalisa", provider: "amazon", variant: "STANDARD" })]: detail(
        "amazon",
        "amazon-lalisa",
        "STANDARD",
        [track(1, "LALISA", "KRA402100098"), track(2, "MONEY", "KRA402100099")],
        { title: "LALISA", upc: "" },
      ),
      [albumDetailKey({ id: "deezer-rock", provider: "deezer", variant: "STANDARD" })]: detail(
        "deezer",
        "deezer-rock",
        "STANDARD",
        [
          track(1, "Lisa Lalisa", "ROCK1"),
          track(2, "Song 2", "ROCK2"),
          track(3, "Song 3", "ROCK3"),
          track(4, "Song 4", "ROCK4"),
          track(5, "Song 5", "ROCK5"),
          track(6, "Song 6", "ROCK6"),
        ],
        { artist: "ROCKVAGANZA", title: "Lisa Lalisa", upc: "" },
      ),
    };
    const groups = groupAlbumReleases(albums, details, "lisa lalisa");
    expect(groups.map((group) => `${group.album}|${group.providers.join("+")}`)).toEqual([
      "LALISA|deezer+tidal+amazon",
      "LALISA|tidal",
      "Lisa Lalisa|deezer",
    ]);
  });

  it("orders grouped releases by provider relevance rank", () => {
    const albums = collectProviderAlbums([
      albumCandidate({ id: "ta", title: "A", upc: "" }),
      albumCandidate({ id: "tb", title: "B", upc: "" }),
      albumCandidate({ id: "tc", title: "C", upc: "" }),
      albumCandidate({ id: "ad", provider: "amazon", title: "D", upc: "" }),
      albumCandidate({ id: "aa", provider: "amazon", title: "A", upc: "" }),
      albumCandidate({ id: "ae", provider: "amazon", title: "E", upc: "" }),
    ]);
    const details = {
      [albumDetailKey({ id: "ta", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "ta",
        "STANDARD",
        [track(1, "A", "ISRC-A")],
        { title: "A", upc: "" },
      ),
      [albumDetailKey({ id: "tb", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "tb",
        "STANDARD",
        [track(1, "B", "ISRC-B")],
        { title: "B", upc: "" },
      ),
      [albumDetailKey({ id: "tc", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "tc",
        "STANDARD",
        [track(1, "C", "ISRC-C")],
        { title: "C", upc: "" },
      ),
      [albumDetailKey({ id: "ad", provider: "amazon", variant: "STANDARD" })]: detail(
        "amazon",
        "ad",
        "STANDARD",
        [track(1, "D", "ISRC-D")],
        { title: "D", upc: "" },
      ),
      [albumDetailKey({ id: "aa", provider: "amazon", variant: "STANDARD" })]: detail(
        "amazon",
        "aa",
        "STANDARD",
        [track(1, "A", "ISRC-A")],
        { title: "A", upc: "" },
      ),
      [albumDetailKey({ id: "ae", provider: "amazon", variant: "STANDARD" })]: detail(
        "amazon",
        "ae",
        "STANDARD",
        [track(1, "E", "ISRC-E")],
        { title: "E", upc: "" },
      ),
    };

    const groups = groupAlbumReleases(albums, details);
    expect(groups.map((group) => group.album)).toEqual(["A", "D", "B", "C", "E"]);
    expect(groups.find((group) => group.album === "A")?.providers).toEqual(["tidal", "amazon"]);
  });

  it("resolves roles from variants and skips duplicate candidates", () => {
    const album = collectProviderAlbums([albumCandidate()])[0];
    expect(album).toBeDefined();
    if (!album) {
      return;
    }
    const group = {
      album: "Demo",
      albums: [album, album],
      artist: "Artist",
      explicit: false,
      key: "group:duplicate",
      providers: ["tidal"],
      trackCount: 1,
      upc: "123456789012",
    };
    const details = {
      [albumDetailKey({ id: "a1", provider: "tidal", variant: "STANDARD" })]: detail(
        "tidal",
        "a1",
        "STANDARD",
        [{ ...track(1, "One", "ISRC1", "SONY_360RA"), role: null }],
      ),
    };

    const rows = buildReleaseTrackGroups(group, details);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.roles.has("360ra")).toBe(true);
    expect(rows[0]?.candidates).toHaveLength(1);
  });

  it("sorts candidates by provider priority and recommends one source per role", () => {
    const candidates = [
      albumCandidate({
        album_id: "a1",
        id: "amazon-stream",
        kind: "track",
        provider: "amazon",
        role: "studio",
        variant: "STANDARD",
      }),
      albumCandidate({
        album_id: "a1",
        id: "tidal-stream",
        kind: "track",
        provider: "tidal",
        role: "studio",
        url: "https://tidal.com/track/tidal-stream",
        variant: "STANDARD",
      }),
      albumCandidate({
        album_id: "a1",
        id: "amazon-360",
        kind: "track",
        provider: "amazon",
        role: "360ra",
        url: "https://amazon/track/amazon-360",
        variant: "SONY_360RA",
      }),
    ];

    expect(sortCandidatesForRole(candidates, "studio").map((item) => item.id)).toEqual([
      "tidal-stream",
      "amazon-stream",
    ]);
    expect(recommendedSources(candidates)).toEqual({
      "360ra": { id: "amazon-360", provider: "amazon" },
      studio: { id: "tidal-stream", provider: "tidal" },
    });
  });
});
