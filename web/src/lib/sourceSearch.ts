import type {
  SourceAlbum,
  SourceAlbumTrack,
  SourceSearchCandidate,
  TrackSourceRole,
  TrackSources,
} from "../api/review";

export interface ProviderAlbum {
  key: string;
  provider: string;
  id: string;
  title: string;
  artist: string;
  explicit: boolean;
  upc: string;
  trackCount: number;
  variants: SourceSearchCandidate[];
}

export interface SourceReleaseGroup {
  key: string;
  album: string;
  artist: string;
  explicit: boolean;
  upc: string;
  trackCount: number;
  providers: string[];
  albums: ProviderAlbum[];
}

export interface SourceTrackGroup {
  key: string;
  title: string;
  artists: string[];
  trackNumber: number;
  roles: Set<TrackSourceRole>;
  candidates: SourceSearchCandidate[];
  explicit: boolean;
  isrc: string;
}

export interface AlbumDetailRequest {
  provider: string;
  id: string;
  variant: string;
}

const PROVIDER_PRIORITY = ["tidal", "qobuz", "amazon", "deezer"];

function normalizeCode(value: string | undefined): string {
  return (value ?? "").trim().toUpperCase();
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

function tokenize(value: string): string[] {
  return normalizeText(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
}

function tokenSetKey(value: string): string {
  return [...new Set(tokenize(value))].sort().join(" ");
}

function searchMatch(
  title: string,
  artist: string,
  queryTokens: ReadonlySet<string>,
): { distance: number; tier: number } {
  if (queryTokens.size === 0) {
    return { distance: 0, tier: 0 };
  }
  const candidateTokens = new Set([...tokenize(title), ...tokenize(artist)]);
  let missing = 0;
  for (const token of queryTokens) {
    if (!candidateTokens.has(token)) {
      missing += 1;
    }
  }
  if (missing === 0) {
    let extra = 0;
    for (const token of candidateTokens) {
      if (!queryTokens.has(token)) {
        extra += 1;
      }
    }
    return extra === 0 ? { distance: 0, tier: 0 } : { distance: extra, tier: 1 };
  }
  return { distance: missing, tier: 2 };
}

function roleFromVariant(variant: string): TrackSourceRole | null {
  switch (normalizeCode(variant)) {
    case "STANDARD":
      return "studio";
    case "DOLBY_ATMOS":
      return "atmos";
    case "SONY_360RA":
      return "360ra";
    default:
      return null;
  }
}

export function providerAlbumKey(provider: string, id: string): string {
  return `${provider}:${id}`;
}

export function albumDetailKey(request: AlbumDetailRequest): string {
  return `${request.provider}:${request.id}:${normalizeCode(request.variant)}`;
}

export function preferredVariant(album: ProviderAlbum): string {
  const standard = album.variants.find((item) => normalizeCode(item.variant) === "STANDARD");
  return (standard ?? album.variants[0])?.variant ?? "STANDARD";
}

export function collectProviderAlbums(candidates: SourceSearchCandidate[]): ProviderAlbum[] {
  const grouped = new Map<string, ProviderAlbum>();
  for (const item of candidates) {
    if (item.kind !== "album") {
      continue;
    }
    const key = providerAlbumKey(item.provider, item.id);
    let album = grouped.get(key);
    if (!album) {
      album = {
        artist: item.artists[0] ?? "",
        explicit: item.explicit,
        id: item.id,
        key,
        provider: item.provider,
        title: item.title || "Unknown release",
        trackCount: item.track_count,
        upc: normalizeCode(item.upc),
        variants: [],
      };
      grouped.set(key, album);
    }
    album.explicit = album.explicit || item.explicit;
    if (!album.upc && item.upc.trim()) {
      album.upc = normalizeCode(item.upc);
    }
    album.trackCount = Math.max(album.trackCount, item.track_count);
    if (!album.artist && item.artists[0]) {
      album.artist = item.artists[0];
    }
    const variantKey = normalizeCode(item.variant);
    if (!album.variants.some((variant) => normalizeCode(variant.variant) === variantKey)) {
      album.variants.push(item);
    }
  }
  return [...grouped.values()];
}

function clusteringKey(album: ProviderAlbum): string {
  return `${normalizeText(album.title)}|${normalizeText(album.artist)}|${album.trackCount.toString()}|${album.explicit ? "explicit" : "clean"}`;
}

export function groupingDetailRequests(albums: ProviderAlbum[]): AlbumDetailRequest[] {
  const clusters = new Map<string, ProviderAlbum[]>();
  for (const album of albums) {
    const key = clusteringKey(album);
    const list = clusters.get(key);
    if (list) {
      list.push(album);
    } else {
      clusters.set(key, [album]);
    }
  }
  const requests = new Map<string, AlbumDetailRequest>();
  for (const cluster of clusters.values()) {
    if (cluster.length < 2) {
      continue;
    }
    for (const album of cluster) {
      const request = {
        id: album.id,
        provider: album.provider,
        variant: preferredVariant(album),
      };
      requests.set(albumDetailKey(request), request);
    }
  }
  return [...requests.values()];
}

function releaseSignature(album: ProviderAlbum, details: Record<string, SourceAlbum>) {
  const detail =
    details[
      albumDetailKey({
        id: album.id,
        provider: album.provider,
        variant: preferredVariant(album),
      })
    ];
  if (!detail) {
    return null;
  }
  const tracks = detail.tracks;
  const isrcList = tracks.map((track) => normalizeCode(track.isrc)).sort();
  return {
    explicit: album.explicit || detail.explicit || tracks.some((track) => track.explicit),
    isrcList,
    trackCount: tracks.length > 0 ? tracks.length : album.trackCount,
    upc: normalizeCode(detail.upc || album.upc),
  };
}

export function groupAlbumReleases(
  albums: ProviderAlbum[],
  details: Record<string, SourceAlbum>,
  query = "",
): SourceReleaseGroup[] {
  const groups: Array<{
    albums: ProviderAlbum[];
    bestRank: number;
    explicit: boolean;
    isrcList: string[];
    key: string;
    trackCount: number;
    upcValues: Set<string>;
  }> = [];
  const providerRanks = new Map<string, number>();
  for (const album of albums) {
    const providerRank = providerRanks.get(album.provider) ?? 0;
    providerRanks.set(album.provider, providerRank + 1);
    const signature = releaseSignature(album, details);
    let target = groups.find((group) => {
      if (!signature) {
        return false;
      }
      if (group.explicit !== signature.explicit) {
        return false;
      }
      if (group.trackCount !== signature.trackCount) {
        return false;
      }
      if (group.isrcList.some((value, index) => value !== signature.isrcList[index])) {
        return false;
      }
      if (
        !signature.isrcList.some((value) => value.length > 0) &&
        signature.upc &&
        group.upcValues.size > 0 &&
        !group.upcValues.has(signature.upc)
      ) {
        const sameProviderEdition = group.albums.some(
          (existing) =>
            existing.provider === album.provider &&
            normalizeText(existing.title) === normalizeText(album.title) &&
            normalizeText(existing.artist) === normalizeText(album.artist),
        );
        if (!sameProviderEdition) {
          return false;
        }
      }
      return true;
    });
    if (!target) {
      target = {
        albums: [],
        bestRank: providerRank,
        explicit: signature?.explicit ?? album.explicit,
        isrcList: signature?.isrcList ?? [],
        key: `release:${album.key}`,
        trackCount: signature?.trackCount ?? album.trackCount,
        upcValues: new Set<string>(),
      };
      groups.push(target);
    }
    target.bestRank = Math.min(target.bestRank, providerRank);
    target.albums.push(album);
    if (!signature) {
      target.key = `release:${album.key}`;
      continue;
    }
    if (signature.upc) {
      target.upcValues.add(signature.upc);
    }
  }
  const mapped = groups.map((group, order) => {
    const first = group.albums[0];
    const providers: string[] = [];
    for (const album of group.albums) {
      if (!providers.includes(album.provider)) {
        providers.push(album.provider);
      }
    }
    const sortedKeys = group.albums
      .map((album) => album.key)
      .sort()
      .join("+");
    const release: SourceReleaseGroup = {
      album: first?.title ?? "Unknown release",
      albums: group.albums,
      artist: first?.artist ?? "",
      explicit: group.explicit,
      key: `group:${sortedKeys}`,
      providers,
      trackCount: group.trackCount,
      upc: [...group.upcValues][0] ?? "",
    };
    return { bestRank: group.bestRank, order, release };
  });
  const queryTokens = new Set(tokenize(query));
  const clusters: Array<{
    bestRank: number;
    distance: number;
    groups: typeof mapped;
    key: string;
    order: number;
    tier: number;
  }> = [];
  for (const entry of mapped) {
    const clusterKey = `${tokenSetKey(entry.release.album)}|${tokenSetKey(entry.release.artist)}`;
    let cluster = clusters.find((item) => item.key === clusterKey);
    if (!cluster) {
      const match = searchMatch(entry.release.album, entry.release.artist, queryTokens);
      cluster = {
        bestRank: entry.bestRank,
        distance: match.distance,
        groups: [],
        key: clusterKey,
        order: entry.order,
        tier: match.tier,
      };
      clusters.push(cluster);
    }
    cluster.bestRank = Math.min(cluster.bestRank, entry.bestRank);
    cluster.order = Math.min(cluster.order, entry.order);
    cluster.groups.push(entry);
  }
  clusters.sort(
    (left, right) =>
      left.tier - right.tier ||
      left.distance - right.distance ||
      left.bestRank - right.bestRank ||
      left.order - right.order,
  );
  return clusters.flatMap((cluster) =>
    cluster.groups
      .sort((left, right) => left.bestRank - right.bestRank || left.order - right.order)
      .map((entry) => entry.release),
  );
}

export interface TrackMatchCandidate {
  artist: string;
  duration_ms?: number | undefined;
  explicit: boolean;
  isrc: string;
  title: string;
}

export interface TrackMatchResult {
  kind: "isrc" | "suggestion" | "none";
  distance?: number;
}

export function matchExistingTrack(
  candidate: TrackMatchCandidate,
  existing: readonly TrackMatchCandidate[],
): { index: number; kind: "isrc" | "suggestion" } | null {
  const isrc = normalizeCode(candidate.isrc);
  if (isrc) {
    const index = existing.findIndex(
      (item) => normalizeCode(item.isrc) === isrc && item.explicit === candidate.explicit,
    );
    if (index >= 0) {
      return { index, kind: "isrc" };
    }
  }
  if (!candidate.isrc) {
    return null;
  }
  let best: { distance: number; index: number } | null = null;
  existing.forEach((item, index) => {
    if (item.explicit !== candidate.explicit) {
      return;
    }
    if (normalizeText(item.title) !== normalizeText(candidate.title)) {
      return;
    }
    if (normalizeText(item.artist) !== normalizeText(candidate.artist)) {
      return;
    }
    if (
      item.duration_ms !== undefined &&
      candidate.duration_ms !== undefined &&
      Math.abs(item.duration_ms - candidate.duration_ms) > 2000
    ) {
      return;
    }
    const distance = Math.abs((item.duration_ms ?? 0) - (candidate.duration_ms ?? 0));
    if (best === null || distance < best.distance) {
      best = { distance, index };
    }
  });
  if (best !== null) {
    const found: { distance: number; index: number } = best;
    return { index: found.index, kind: "suggestion" };
  }
  return null;
}

export function durationMismatch(left: number | undefined, right: number | undefined): boolean {
  return left !== undefined && right !== undefined && Math.abs(left - right) > 2000;
}

export function formatDuration(ms: number | undefined): string {
  if (!ms || ms <= 0) {
    return "—";
  }
  const totalSeconds = Math.floor(ms / 1000);
  return `${Math.floor(totalSeconds / 60).toString()}:${(totalSeconds % 60)
    .toString()
    .padStart(2, "0")}`;
}

export function hasAtmosOnlyBadge(group: SourceReleaseGroup): boolean {
  const roles = new Set<TrackSourceRole>();
  for (const album of group.albums) {
    for (const variant of album.variants) {
      const role = roleFromVariant(variant.variant);
      if (role) {
        roles.add(role);
      }
    }
  }
  return roles.size === 1 && roles.has("atmos");
}

export interface ReleaseAlbumLink {
  provider: string;
  url: string;
}

export interface ReleaseDisplay {
  artist: string;
  coverUrl: string;
  links: ReleaseAlbumLink[];
  trackCount: number;
  type: "Album" | "EP" | "Single";
  year: number;
}

export function releaseTypeLabel(trackCount: number): "Album" | "EP" | "Single" {
  if (trackCount <= 1) {
    return "Single";
  }
  if (trackCount <= 6) {
    return "EP";
  }
  return "Album";
}

export function releaseDisplay(
  group: SourceReleaseGroup,
  details: Record<string, SourceAlbum>,
): ReleaseDisplay {
  const loadedAlbums = group.albums.flatMap((album) =>
    album.variants
      .map(
        (variant) =>
          details[
            albumDetailKey({
              id: album.id,
              provider: album.provider,
              variant: variant.variant || "STANDARD",
            })
          ],
      )
      .filter((detail): detail is SourceAlbum => detail !== undefined),
  );
  let artist = group.artist;
  let coverUrl = "";
  let trackCount = group.trackCount;
  let year = 0;
  for (const album of loadedAlbums) {
    if (!artist && album.artist) {
      artist = album.artist;
    }
    if (!coverUrl && album.cover_url) {
      coverUrl = album.cover_url;
    }
    if (!year && album.year > 0) {
      year = album.year;
    }
    trackCount = Math.max(trackCount, album.tracks.length);
  }
  const links: ReleaseAlbumLink[] = [];
  for (const provider of group.providers) {
    const albums = group.albums.filter((album) => album.provider === provider);
    let url = "";
    for (const album of albums) {
      for (const variant of album.variants) {
        const detail =
          details[
            albumDetailKey({
              id: album.id,
              provider: album.provider,
              variant: variant.variant || "STANDARD",
            })
          ];
        if (!url && detail?.url) {
          url = detail.url;
        }
        if (!url && variant.url) {
          url = variant.url;
        }
      }
    }
    if (url) {
      links.push({ provider, url });
    }
  }
  return {
    artist,
    coverUrl,
    links,
    trackCount,
    type: releaseTypeLabel(trackCount),
    year,
  };
}

export function releaseDetailRequests(group: SourceReleaseGroup): AlbumDetailRequest[] {
  const requests = new Map<string, AlbumDetailRequest>();
  for (const album of group.albums) {
    for (const variant of album.variants) {
      const request = {
        id: album.id,
        provider: album.provider,
        variant: variant.variant || "STANDARD",
      };
      requests.set(albumDetailKey(request), request);
    }
  }
  return [...requests.values()];
}

function candidateFromTrack(
  provider: string,
  album: ProviderAlbum,
  detail: SourceAlbum,
  searchVariant: SourceSearchCandidate,
  track: SourceAlbumTrack,
): SourceSearchCandidate {
  const role =
    track.role ??
    roleFromVariant(track.variant || detail.variant || searchVariant.variant) ??
    searchVariant.role;
  return {
    album: detail.title,
    album_id: detail.id,
    artists: track.artists,
    duration_ms: track.duration_ms,
    explicit: track.explicit,
    id: track.id,
    isrc: track.isrc,
    kind: "track",
    provider,
    quality: track.quality ?? searchVariant.quality,
    role,
    title: track.title,
    track_count: detail.tracks.length,
    track_number: track.number,
    upc: detail.upc || album.upc,
    url: track.url,
    variant: track.variant || detail.variant || searchVariant.variant,
  };
}

export function buildReleaseTrackGroups(
  group: SourceReleaseGroup,
  details: Record<string, SourceAlbum>,
): SourceTrackGroup[] {
  const rows = new Map<string, SourceTrackGroup>();
  const seenCandidates = new Set<string>();
  for (const album of group.albums) {
    for (const searchVariant of album.variants) {
      const detail =
        details[
          albumDetailKey({
            id: album.id,
            provider: album.provider,
            variant: searchVariant.variant || "STANDARD",
          })
        ];
      if (!detail) {
        continue;
      }
      for (const track of detail.tracks) {
        const candidate = candidateFromTrack(album.provider, album, detail, searchVariant, track);
        const candidateKey = [
          candidate.provider,
          candidate.id,
          candidate.role ?? "",
          normalizeCode(candidate.variant),
        ].join("|");
        if (seenCandidates.has(candidateKey)) {
          continue;
        }
        seenCandidates.add(candidateKey);
        const isrc = normalizeCode(track.isrc);
        const key = isrc
          ? `isrc:${isrc}`
          : `fallback:${track.number.toString()}:${normalizeText(track.title)}`;
        let row = rows.get(key);
        if (!row) {
          row = {
            artists: track.artists,
            candidates: [],
            explicit: track.explicit,
            isrc,
            key,
            roles: new Set<TrackSourceRole>(),
            title: track.title,
            trackNumber: track.number,
          };
          rows.set(key, row);
        }
        row.explicit = row.explicit || track.explicit;
        row.candidates.push(candidate);
        if (candidate.role) {
          row.roles.add(candidate.role);
        }
        if (row.trackNumber <= 0 && track.number > 0) {
          row.trackNumber = track.number;
        }
        if (row.artists.length === 0 && track.artists.length > 0) {
          row.artists = track.artists;
        }
      }
    }
  }
  return [...rows.values()].sort((left, right) => {
    const leftNumber = left.trackNumber > 0 ? left.trackNumber : Number.MAX_SAFE_INTEGER;
    const rightNumber = right.trackNumber > 0 ? right.trackNumber : Number.MAX_SAFE_INTEGER;
    return leftNumber - rightNumber || left.title.localeCompare(right.title);
  });
}

function providerRank(provider: string): number {
  const index = PROVIDER_PRIORITY.indexOf(provider);
  return index === -1 ? PROVIDER_PRIORITY.length : index;
}

export function sortCandidatesForRole(
  candidates: SourceSearchCandidate[],
  role: TrackSourceRole,
): SourceSearchCandidate[] {
  return candidates
    .filter((candidate) => candidate.role === role)
    .sort(
      (left, right) =>
        providerRank(left.provider) - providerRank(right.provider) ||
        right.duration_ms - left.duration_ms,
    );
}

export function recommendedSources(candidates: SourceSearchCandidate[]): TrackSources {
  const sources: TrackSources = {};
  for (const role of ["studio", "atmos", "360ra"] as const) {
    const recommended = sortCandidatesForRole(candidates, role)[0];
    if (recommended) {
      sources[role] = { id: recommended.id, provider: recommended.provider };
    }
  }
  return sources;
}
