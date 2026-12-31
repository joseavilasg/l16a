import { PanelLeft } from "lucide-react";
import { type FormEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ReviewTrack,
  SourceAlbum,
  SourceProvider,
  SourceQuality,
  SourceSearchCandidate,
  TrackSourceRole,
  TrackSources,
} from "../api/review";
import { fetchSourceAlbum, saveTrackSources, searchSourceCatalog } from "../api/review";
import { TitleWithBadges } from "../components/Badges/TitleWithBadges";
import { Icon } from "../components/icons/Icon";
import { SidePanel } from "../components/Panel/SidePanel";
import { SplitPanel } from "../components/Panel/SplitPanel";
import {
  type AlbumDetailRequest,
  albumDetailKey,
  buildReleaseTrackGroups,
  collectProviderAlbums,
  groupAlbumReleases,
  groupingDetailRequests,
  hasAtmosOnlyBadge,
  matchExistingTrack,
  preferredVariant,
  releaseDetailRequests,
  releaseDisplay,
  sortCandidatesForRole,
} from "../lib/sourceSearch";
import styles from "./SourcesPage.module.css";
import { useWorkspacePage } from "./useWorkspacePage";

const ROLES: { label: string; role: TrackSourceRole }[] = [
  { label: "Studio", role: "studio" },
  { label: "Dolby Atmos", role: "atmos" },
  { label: "360RA", role: "360ra" },
];

const PANEL_STORAGE_KEY = "l16a.sources.panel";
const SECTIONS_STORAGE_KEY = "l16a.sources.sections";

type RowDecision = "undecided" | "merge" | "skip" | "new";

interface SectionVisibility {
  results: boolean;
  workspace: boolean;
}

function readPanelOpen(): boolean {
  try {
    return window.localStorage.getItem(PANEL_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function readSectionsOpen(): SectionVisibility {
  try {
    const raw = window.localStorage.getItem(SECTIONS_STORAGE_KEY);
    if (!raw) {
      return { results: true, workspace: true };
    }
    const parsed = JSON.parse(raw) as Partial<SectionVisibility>;
    const workspace = parsed.workspace !== false;
    const results = parsed.results !== false;
    if (!workspace && !results) {
      return { results: true, workspace: true };
    }
    return { results, workspace };
  } catch {
    return { results: true, workspace: true };
  }
}

interface DraftTrack extends ReviewTrack {
  candidates: SourceSearchCandidate[];
  id: string;
  sources: TrackSources;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

interface TrackIdentity {
  explicit?: boolean;
  title: string;
}

function explicitKey(explicit: boolean | undefined): string {
  return explicit ? "explicit" : "clean";
}

function sameRoleIsrc(track: ReviewTrack, candidate: SourceSearchCandidate): boolean {
  if (!candidate.role) {
    return false;
  }
  const source = track.sources?.[candidate.role];
  const sourceIsrc = (source?.isrc ?? "").trim().toUpperCase();
  const candidateIsrc = candidate.isrc.trim().toUpperCase();
  return (
    Boolean(sourceIsrc) &&
    sourceIsrc === candidateIsrc &&
    Boolean(track.explicit) === candidate.explicit
  );
}

function explicitMapKey(value: string, explicit: boolean | undefined): string {
  return `${value}|${explicitKey(explicit)}`;
}

function addCandidate(
  map: Map<string, SourceSearchCandidate[]>,
  key: string,
  candidate: SourceSearchCandidate,
): void {
  if (!key) {
    return;
  }
  const list = map.get(key) ?? [];
  const candidateKey = [
    candidate.provider,
    candidate.id,
    candidate.role ?? "",
    normalizeText(candidate.variant),
  ].join("|");
  if (
    !list.some(
      (existing) =>
        [existing.provider, existing.id, existing.role ?? "", normalizeText(existing.variant)].join(
          "|",
        ) === candidateKey,
    )
  ) {
    list.push(candidate);
  }
  map.set(key, list);
}

function formatDuration(durationMs: number): string {
  if (durationMs <= 0) {
    return "—";
  }
  const totalSeconds = Math.floor(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString()}:${seconds.toString().padStart(2, "0")}`;
}

function formatQuality(quality: SourceQuality | null): string {
  if (!quality) {
    return "";
  }
  const format = quality.format.toUpperCase();
  if (format === "FLAC") {
    return `FLAC ${quality.bit_depth.toString()}/${quality.sample_rate.toString()}`;
  }
  if (quality.codec) {
    return `${quality.codec} ${quality.bitrate.toString()} kbps`;
  }
  return format;
}

function providerDisplayName(providers: SourceProvider[], providerId: string): string {
  const provider = providers.find((item) => item.id === providerId);
  if (provider?.name) {
    return provider.name;
  }
  return providerId.charAt(0).toUpperCase() + providerId.slice(1);
}

function currentSources(track: ReviewTrack): TrackSources {
  const current: TrackSources = {};
  for (const [key, source] of Object.entries(track.sources ?? {})) {
    if (source) {
      current[key as TrackSourceRole] = source;
    }
  }
  return current;
}

interface AlbumDetailsResult {
  loaded: Record<string, SourceAlbum>;
  error: string | null;
}

async function fetchAlbumDetails(requests: AlbumDetailRequest[]): Promise<AlbumDetailsResult> {
  const results = await Promise.all(
    requests.map(async (request) => {
      try {
        const album = await fetchSourceAlbum(request.provider, request.id, request.variant);
        return { album, error: null as string | null, request };
      } catch (error) {
        return {
          album: null,
          error: error instanceof Error ? error.message : "Could not load release details",
          request,
        };
      }
    }),
  );
  const loaded: Record<string, SourceAlbum> = {};
  let firstError: string | null = null;
  for (const result of results) {
    if (result.album) {
      loaded[albumDetailKey(result.request)] = result.album;
    } else if (firstError === null) {
      firstError = result.error;
    }
  }
  return { error: firstError, loaded };
}

function roleState(
  sources: TrackSources,
  role: TrackSourceRole,
  candidates: SourceSearchCandidate[],
): { className: string; label: string } {
  const source = sources[role];
  if (source) {
    return { className: styles.ok ?? "", label: "Matched" };
  }
  if (candidates.length > 0) {
    return { className: styles.warn ?? "", label: "Ambiguous: choose one" };
  }
  return { className: styles.warn ?? "", label: "Missing" };
}

export function SourcesPage() {
  const { workspace, workspaceSlug, selectedTrack, selectTrack, updateWorkspace } =
    useWorkspacePage();
  const [providers, setProviders] = useState<SourceProvider[]>([]);
  const [disabledProviders, setDisabledProviders] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [albumCandidates, setAlbumCandidates] = useState<SourceSearchCandidate[]>([]);
  const [groupingDetails, setGroupingDetails] = useState<Record<string, SourceAlbum>>({});
  const [albumDetails, setAlbumDetails] = useState<Record<string, SourceAlbum>>({});
  const [searchDone, setSearchDone] = useState(false);
  const [selectedReleaseKey, setSelectedReleaseKey] = useState<string | null>(null);
  const [rowDecisions, setRowDecisions] = useState<Record<string, RowDecision>>({});
  const [savingRole, setSavingRole] = useState<TrackSourceRole | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [releaseLoading, setReleaseLoading] = useState(false);
  const [draftTracks, setDraftTracks] = useState<DraftTrack[]>([]);
  const [removeDraftId, setRemoveDraftId] = useState<string | null>(null);
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [sideOpen, setSideOpen] = useState(readPanelOpen);
  const [sectionsOpen, setSectionsOpen] = useState<SectionVisibility>(readSectionsOpen);
  const albumDetailsRef = useRef<Record<string, SourceAlbum>>({});
  const pendingDetailsRef = useRef(new Map<string, Promise<string | null>>());
  const searchGenerationRef = useRef(0);

  useEffect(() => {
    try {
      window.localStorage.setItem(PANEL_STORAGE_KEY, sideOpen ? "true" : "false");
    } catch {
      // Storage can be unavailable in private or restricted contexts.
    }
  }, [sideOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SECTIONS_STORAGE_KEY, JSON.stringify(sectionsOpen));
    } catch {
      // Storage can be unavailable in private or restricted contexts.
    }
  }, [sectionsOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.shiftKey) {
        return;
      }
      const primary = event.ctrlKey || event.metaKey;
      if (primary && !event.altKey && event.code === "KeyB") {
        event.preventDefault();
        event.stopPropagation();
        setSideOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, []);

  const toggleSection = (section: keyof SectionVisibility) => {
    setSectionsOpen((current) => {
      const next = { ...current, [section]: !current[section] };
      if (!next.workspace && !next.results) {
        next[section === "workspace" ? "results" : "workspace"] = true;
      }
      return next;
    });
  };

  const applyAlbumDetails = useCallback(
    (loaded: Record<string, SourceAlbum>, generation: number) => {
      if (generation !== searchGenerationRef.current) {
        return;
      }
      if (Object.keys(loaded).length === 0) {
        return;
      }
      albumDetailsRef.current = { ...albumDetailsRef.current, ...loaded };
      setAlbumDetails((current) => {
        const hasNew = Object.keys(loaded).some((key) => !current[key]);
        return hasNew ? { ...current, ...loaded } : current;
      });
    },
    [],
  );

  const requestAlbumDetails = useCallback(
    async (requests: AlbumDetailRequest[], generation: number): Promise<string | null> => {
      const fresh: AlbumDetailRequest[] = [];
      const waiters: Promise<string | null>[] = [];
      for (const request of requests) {
        const key = albumDetailKey(request);
        if (albumDetailsRef.current[key]) {
          continue;
        }
        const pendingKey = `${generation.toString()}:${key}`;
        const pending = pendingDetailsRef.current.get(pendingKey);
        if (pending) {
          waiters.push(pending);
          continue;
        }
        fresh.push(request);
      }
      if (fresh.length > 0) {
        const batchPromise = (async (): Promise<string | null> => {
          try {
            const result = await fetchAlbumDetails(fresh);
            if (generation !== searchGenerationRef.current) {
              return null;
            }
            applyAlbumDetails(result.loaded, generation);
            return result.error;
          } catch (error) {
            return error instanceof Error ? error.message : "Could not load release details";
          } finally {
            for (const request of fresh) {
              pendingDetailsRef.current.delete(
                `${generation.toString()}:${albumDetailKey(request)}`,
              );
            }
          }
        })();
        for (const request of fresh) {
          pendingDetailsRef.current.set(
            `${generation.toString()}:${albumDetailKey(request)}`,
            batchPromise,
          );
        }
        waiters.push(batchPromise);
      }
      const errors = await Promise.all(waiters);
      return errors.find((error) => error !== null) ?? null;
    },
    [applyAlbumDetails],
  );

  const runSearch = useCallback(
    async (searchQuery: string, refresh = false) => {
      const trimmed = searchQuery.trim();
      if (!trimmed) {
        return;
      }
      setSearching(true);
      setSearchError(null);
      setSearchDone(true);
      setDetailError(null);
      setSelectedReleaseKey(null);
      setSelectedDraftId(null);
      setRowDecisions({});
      searchGenerationRef.current += 1;
      const generation = searchGenerationRef.current;
      pendingDetailsRef.current.clear();
      try {
        const response = await searchSourceCatalog(trimmed, { kind: "album", refresh });
        setProviders(response.providers);
        const albums = collectProviderAlbums(response.results);
        const groupingRefs = groupingDetailRequests(albums);
        const matchingRefs = albums
          .filter((album) =>
            (workspace?.tracks ?? []).some((track) => {
              const albumTitle = normalizeText(album.title);
              return (
                albumTitle === normalizeText(track.album) ||
                albumTitle === normalizeText(track.title)
              );
            }),
          )
          .flatMap((album) =>
            album.variants.map((variant) => ({
              id: album.id,
              provider: album.provider,
              variant: variant.variant || "STANDARD",
            })),
          );
        const requestMap = new Map<string, AlbumDetailRequest>();
        for (const request of [...groupingRefs, ...matchingRefs]) {
          requestMap.set(albumDetailKey(request), request);
        }
        let loadedDetails: Record<string, SourceAlbum> = {};
        if (requestMap.size > 0) {
          const result = await fetchAlbumDetails([...requestMap.values()]);
          loadedDetails = result.loaded;
          if (result.error) {
            setDetailError(result.error);
          }
        }
        albumDetailsRef.current = loadedDetails;
        const groupedReleases = groupAlbumReleases(albums, loadedDetails, trimmed);
        setGroupingDetails(loadedDetails);
        setAlbumDetails(loadedDetails);
        setAlbumCandidates(response.results);
        const prefetched = new Set<string>();
        for (const release of groupedReleases) {
          const missing = releaseDetailRequests(release).filter((request) => {
            const key = albumDetailKey(request);
            if (loadedDetails[key] || prefetched.has(key)) {
              return false;
            }
            prefetched.add(key);
            return true;
          });
          if (missing.length > 0) {
            void requestAlbumDetails(missing, generation);
          }
        }
      } catch (error) {
        albumDetailsRef.current = {};
        setProviders([]);
        setAlbumCandidates([]);
        setGroupingDetails({});
        setAlbumDetails({});
        setSearchError(error instanceof Error ? error.message : "Search failed");
      } finally {
        setSearching(false);
      }
    },
    [requestAlbumDetails, workspace],
  );

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (searching) {
      return;
    }
    void runSearch(query);
  };

  const retry = () => {
    if (query.trim()) {
      void runSearch(query, true);
    }
  };

  const clearSearch = () => {
    searchGenerationRef.current += 1;
    pendingDetailsRef.current.clear();
    albumDetailsRef.current = {};
    setQuery("");
    setProviders([]);
    setAlbumCandidates([]);
    setGroupingDetails({});
    setAlbumDetails({});
    setSearchError(null);
    setDetailError(null);
    setSearchDone(false);
    setSelectedReleaseKey(null);
    setSelectedDraftId(null);
    setRowDecisions({});
  };

  const releases = useMemo(() => {
    const visible = albumCandidates.filter((item) => !disabledProviders.has(item.provider));
    return groupAlbumReleases(collectProviderAlbums(visible), groupingDetails, query);
  }, [albumCandidates, disabledProviders, groupingDetails, query]);

  const selectedRelease = releases.find((release) => release.key === selectedReleaseKey) ?? null;

  useEffect(() => {
    if (!selectedRelease) {
      setReleaseLoading(false);
      return;
    }
    const missing = releaseDetailRequests(selectedRelease).filter(
      (request) => !albumDetails[albumDetailKey(request)],
    );
    if (missing.length === 0) {
      setReleaseLoading(false);
      return;
    }
    let cancelled = false;
    const generation = searchGenerationRef.current;
    setReleaseLoading(true);
    setDetailError(null);
    void requestAlbumDetails(missing, generation)
      .then((error) => {
        if (!cancelled && generation === searchGenerationRef.current && error) {
          setDetailError(error);
        }
      })
      .finally(() => {
        if (!cancelled && generation === searchGenerationRef.current) {
          setReleaseLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [albumDetails, requestAlbumDetails, selectedRelease]);

  const selectedReleaseRows = useMemo(() => {
    if (!selectedRelease) {
      return [];
    }
    const existingTracks = [...(workspace?.tracks ?? []), ...draftTracks];
    const existingCandidates = existingTracks.map((track) => ({
      artist: track.artist,
      duration_ms: undefined,
      explicit: track.explicit,
      isrc: "",
      title: track.title,
    }));
    return buildReleaseTrackGroups(selectedRelease, albumDetails).map((row) => {
      const firstCandidate = row.candidates[0];
      const exact = existingTracks.find((track) =>
        row.candidates.some((candidate) => sameRoleIsrc(track, candidate)),
      );
      const match = exact
        ? null
        : matchExistingTrack(
            {
              artist: row.artists[0] ?? selectedRelease.artist,
              duration_ms: firstCandidate?.duration_ms,
              explicit: row.explicit,
              isrc: row.isrc,
              title: row.title,
            },
            existingCandidates,
          );
      const suggestedTrack = exact ?? (match ? existingTracks[match.index] : undefined);
      const selectedKey = `${selectedRelease.key}:${row.key}`;
      const override = rowDecisions[selectedKey];
      const isSuggestion = match?.kind === "suggestion";
      const decision: RowDecision = override ?? (isSuggestion ? "undecided" : "merge");
      const forceNew = decision === "new";
      const matchedTrack = forceNew ? undefined : suggestedTrack;
      const matchedRoles = suggestedTrack
        ? new Set(Object.keys(suggestedTrack.sources ?? {}))
        : new Set<string>();
      const missingRoles =
        matchedRoles.size > 0 ? [...row.roles].filter((role) => !matchedRoles.has(role)) : [];
      const alreadyInWorkspace = suggestedTrack !== undefined && missingRoles.length === 0;
      const uncertain =
        isSuggestion &&
        !alreadyInWorkspace &&
        !forceNew &&
        decision !== "merge" &&
        decision !== "skip";
      return {
        ...row,
        alreadyInWorkspace,
        decision: alreadyInWorkspace ? "merge" : decision,
        matchedTrack: matchedTrack ?? null,
        matchKind: exact ? ("isrc" as const) : match ? match.kind : null,
        missingRoles,
        selectionKey: selectedKey,
        suggestedTrack: suggestedTrack ?? null,
        uncertain,
      };
    });
  }, [albumDetails, draftTracks, rowDecisions, selectedRelease, workspace]);

  const loadedTrackCandidates = useMemo(() => {
    const byIsrc = new Map<string, SourceSearchCandidate[]>();
    const byTitle = new Map<string, SourceSearchCandidate[]>();
    for (const release of releases) {
      for (const row of buildReleaseTrackGroups(release, albumDetails)) {
        const isrcKey = explicitMapKey(row.isrc.trim().toUpperCase(), row.explicit);
        const titleKey = explicitMapKey(normalizeText(row.title), row.explicit);
        for (const candidate of row.candidates) {
          addCandidate(byTitle, titleKey, candidate);
          addCandidate(byIsrc, isrcKey, candidate);
        }
      }
    }
    return { byIsrc, byTitle };
  }, [albumDetails, releases]);

  const candidatesForTrack = (
    track: TrackIdentity,
    sources: TrackSources,
    fallback: SourceSearchCandidate[] = [],
  ): SourceSearchCandidate[] => {
    const collected: SourceSearchCandidate[] = [];
    const seen = new Set<string>();
    const add = (candidate: SourceSearchCandidate) => {
      const key = `${candidate.role ?? ""}|${candidate.provider}|${candidate.id}|${candidate.variant}`;
      if (!seen.has(key)) {
        seen.add(key);
        collected.push(candidate);
      }
    };
    for (const source of Object.values(sources)) {
      const isrcKey = (source?.isrc ?? "").trim().toUpperCase();
      if (isrcKey) {
        for (const candidate of loadedTrackCandidates.byIsrc.get(
          explicitMapKey(isrcKey, track.explicit),
        ) ?? []) {
          add(candidate);
        }
      }
    }
    for (const candidate of loadedTrackCandidates.byTitle.get(
      explicitMapKey(normalizeText(track.title), track.explicit),
    ) ?? []) {
      add(candidate);
    }
    for (const candidate of fallback) {
      add(candidate);
    }
    return collected;
  };

  const selectedDraft = draftTracks.find((draft) => draft.id === selectedDraftId) ?? null;

  const saveCandidate = async (
    track: ReviewTrack,
    role: TrackSourceRole,
    candidate: SourceSearchCandidate,
  ) => {
    setSavingRole(role);
    setSaveError(null);
    try {
      const next = currentSources(track);
      next[role] = { id: candidate.id, isrc: candidate.isrc, provider: candidate.provider };
      const updated = await saveTrackSources(workspaceSlug, track.number, next);
      updateWorkspace(updated);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save source");
    } finally {
      setSavingRole(null);
    }
  };

  const selectDraftCandidate = (
    draftId: string,
    role: TrackSourceRole,
    candidate: SourceSearchCandidate,
  ) => {
    setDraftTracks((current) =>
      current.map((draft) =>
        draft.id === draftId
          ? {
              ...draft,
              sources: {
                ...draft.sources,
                [role]: {
                  id: candidate.id,
                  isrc: candidate.isrc,
                  provider: candidate.provider,
                },
              },
            }
          : draft,
      ),
    );
  };

  const assignRoles = (
    current: TrackSources,
    roles: TrackSourceRole[],
    rowCandidates: SourceSearchCandidate[],
  ): TrackSources => {
    const next: TrackSources = { ...current };
    for (const role of roles) {
      const candidate = sortCandidatesForRole(rowCandidates, role)[0];
      if (candidate) {
        next[role] = {
          id: candidate.id,
          isrc: candidate.isrc,
          provider: candidate.provider,
        };
      }
    }
    return next;
  };

  const clearRowDecisions = () => setRowDecisions({});

  const addSelectedTracks = () => {
    if (!selectedRelease) {
      return;
    }
    const additions = selectedReleaseRows.filter(
      (row) => !row.alreadyInWorkspace && row.decision !== "skip" && row.decision !== "undecided",
    );
    if (additions.length === 0) {
      return;
    }
    const firstAlbum = selectedRelease.albums[0];
    const firstDetail = firstAlbum
      ? albumDetails[
          albumDetailKey({
            id: firstAlbum.id,
            provider: firstAlbum.provider,
            variant: preferredVariant(firstAlbum),
          })
        ]
      : undefined;
    const artist = selectedRelease.artist || additions[0]?.artists[0] || "Unknown artist";
    const year = firstDetail?.year ?? new Date().getFullYear();
    const cover = firstDetail?.cover_url ?? "";
    const mergedDraftIds = new Map<
      string,
      { track: ReviewTrack; roles: TrackSourceRole[]; candidates: SourceSearchCandidate[] }
    >();
    for (const row of additions) {
      const matchedDraft = row.matchedTrack
        ? draftTracks.find((draft) => draft.id === (row.matchedTrack as DraftTrack).id)
        : undefined;
      if (row.matchedTrack && matchedDraft) {
        const entry = mergedDraftIds.get(matchedDraft.id) ?? {
          candidates: [],
          roles: [],
          track: matchedDraft,
        };
        entry.roles.push(...row.missingRoles);
        entry.candidates.push(...row.candidates);
        mergedDraftIds.set(matchedDraft.id, entry);
      }
    }
    const mergedWorkspace = new Map<
      number,
      { track: ReviewTrack; roles: TrackSourceRole[]; candidates: SourceSearchCandidate[] }
    >();
    for (const row of additions) {
      if (!row.matchedTrack) {
        continue;
      }
      const isDraft = draftTracks.some((draft) => draft.id === (row.matchedTrack as DraftTrack).id);
      if (isDraft) {
        continue;
      }
      const existing = mergedWorkspace.get(row.matchedTrack.number) ?? {
        candidates: [],
        roles: [],
        track: row.matchedTrack,
      };
      existing.roles.push(...row.missingRoles);
      existing.candidates.push(...row.candidates);
      mergedWorkspace.set(row.matchedTrack.number, existing);
    }
    for (const entry of mergedWorkspace.values()) {
      const next = assignRoles(entry.track.sources ?? {}, entry.roles, entry.candidates);
      void saveTrackSources(workspaceSlug, entry.track.number, next)
        .then((updated) => updateWorkspace(updated))
        .catch((error: unknown) =>
          setSaveError(error instanceof Error ? error.message : "Could not save source"),
        );
    }
    if (mergedDraftIds.size > 0) {
      setDraftTracks((current) =>
        current.map((draft) => {
          const merged = mergedDraftIds.get(draft.id);
          if (!merged) {
            return draft;
          }
          return {
            ...draft,
            candidates: [...draft.candidates, ...merged.candidates],
            sources: assignRoles(draft.sources, merged.roles, merged.candidates),
          };
        }),
      );
    }
    const newRows = additions.filter((row) => !row.matchedTrack);
    const firstNumber =
      Math.max(
        0,
        ...(workspace?.tracks ?? []).map((track) => track.number),
        ...draftTracks.map((track) => track.number),
      ) + 1;
    const created: DraftTrack[] = newRows.map((row, index) => {
      const number = firstNumber + index;
      return {
        album: selectedRelease.album,
        artist: row.artists.join(", ") || artist,
        audiost_project: `${number.toString().padStart(2, "0")}. ${artist} - ${row.title}`,
        candidates: row.candidates,
        cover,
        explicit: row.explicit,
        id: `draft-${number.toString()}-${normalizeText(row.title)}`,
        number,
        sources: assignRoles({}, [...row.roles], row.candidates),
        title: row.title,
        versions: [],
        year,
      };
    });
    if (created.length > 0) {
      setDraftTracks((current) => [...current, ...created]);
      setSelectedDraftId(created[0]?.id ?? null);
      setSelectedReleaseKey(null);
    }
    clearRowDecisions();
  };

  if (!workspace) {
    return null;
  }

  const renderProviderBar = () => {
    return (
      <div className={styles.providerBar}>
        {providers.map((provider) => {
          if (provider.status === "unavailable") {
            return (
              <span className={styles.warn} key={provider.id} title={provider.reason}>
                {provider.name} ✕
              </span>
            );
          }
          const enabled = !disabledProviders.has(provider.id);
          return (
            <button
              aria-pressed={enabled}
              className={`${styles.providerButton} ${enabled ? styles.providerOn : ""}`}
              key={provider.id}
              onClick={() =>
                setDisabledProviders((current) => {
                  const next = new Set(current);
                  if (next.has(provider.id)) {
                    next.delete(provider.id);
                  } else {
                    next.add(provider.id);
                  }
                  return next;
                })
              }
              title={`${provider.name} · ${provider.subscription || "account"}`}
              type="button"
            >
              {provider.name} {enabled ? "✓" : "off"}
            </button>
          );
        })}
        {providers.some((provider) => provider.status === "unavailable") || searchError ? (
          <>
            {searchError ? <span className={styles.warn}>{searchError}</span> : null}
            <button onClick={retry} type="button">
              Retry
            </button>
          </>
        ) : null}
        {searchDone ? (
          <button onClick={clearSearch} type="button">
            Clear search
          </button>
        ) : null}
      </div>
    );
  };

  const renderRelease = () => {
    if (!selectedRelease) {
      return <div className={styles.emptyState}>Open a release to see its tracks.</div>;
    }
    if (releaseLoading) {
      return <div className={styles.emptyState}>Loading release…</div>;
    }
    const rows = selectedReleaseRows;
    const summary = releaseDisplay(selectedRelease, albumDetails);
    const selectableRows = rows.filter((row) => !row.alreadyInWorkspace);
    const includedRow = (row: (typeof rows)[number]): boolean =>
      row.alreadyInWorkspace || row.decision === "merge" || row.decision === "new";
    const allSelected =
      selectableRows.length > 0 && selectableRows.every((row) => includedRow(row));
    const addableRows = selectableRows.filter((row) => includedRow(row));
    const addableCount = addableRows.length;
    const mergeCount = addableRows.filter((row) => row.matchedTrack).length;
    const ambiguousRows = rows.filter((row) => row.uncertain);
    const addLabel =
      mergeCount > 0
        ? `Add ${addableCount} to workspace`
        : `Add ${addableCount} track${addableCount === 1 ? "" : "s"}`;
    const setDecision = (selectionKey: string, decision: RowDecision) => {
      setRowDecisions((current) => ({ ...current, [selectionKey]: decision }));
    };
    const toggleRow = (row: (typeof rows)[number]) => {
      setDecision(row.selectionKey, includedRow(row) ? "skip" : "merge");
    };
    const toggleAll = () => {
      setRowDecisions((current) => {
        const next = { ...current };
        for (const row of selectableRows) {
          next[row.selectionKey] = allSelected ? "skip" : "merge";
        }
        return next;
      });
    };
    return (
      <>
        <div className={styles.hero}>
          <div className={styles.heroCover}>
            {summary.coverUrl ? (
              <img alt={`${selectedRelease.album} cover`} src={summary.coverUrl} />
            ) : (
              <span aria-label={`${selectedRelease.album} cover`} role="img">
                Cover
              </span>
            )}
          </div>
          <div className={styles.heroInfo}>
            <h4>
              <TitleWithBadges explicit={selectedRelease.explicit}>
                {selectedRelease.album}
              </TitleWithBadges>
            </h4>
            <p className={styles.heroMeta}>
              <b>{summary.artist}</b>
              {" · "}
              {summary.type}
              {summary.year > 0 ? ` · ${summary.year.toString()}` : ""}
              {" · "}
              {rows.length} {rows.length === 1 ? "track" : "tracks"}
            </p>
            {summary.links.length > 0 ? (
              <p className={styles.heroLinks}>
                {summary.links.map((link) => (
                  <a
                    aria-label={`Open ${providerDisplayName(providers, link.provider)} album`}
                    href={link.url}
                    key={link.provider}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {providerDisplayName(providers, link.provider)} ↗
                  </a>
                ))}
              </p>
            ) : null}
          </div>
        </div>
        {detailError ? <p className={styles.warn}>{detailError}</p> : null}
        <div className={styles.scroll}>
          <table className={styles.coverTable}>
            <thead>
              <tr>
                <th>#</th>
                <th>
                  <input
                    aria-label="Select all"
                    checked={allSelected}
                    disabled={selectableRows.length === 0}
                    onChange={toggleAll}
                    type="checkbox"
                  />
                </th>
                <th>Track</th>
                {ROLES.map(({ label, role }) => (
                  <th key={role}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const included = includedRow(row);
                const suggested = row.suggestedTrack;
                const showDecision = Boolean(suggested) && !row.alreadyInWorkspace && included;
                const missingRoleLabels = row.missingRoles
                  .map((role) => ROLES.find((item) => item.role === role)?.label ?? role)
                  .join(", ");
                return (
                  <Fragment key={row.key}>
                    <tr>
                      <td>{row.trackNumber > 0 ? row.trackNumber : "—"}</td>
                      <td>
                        <input
                          aria-label={`Include ${row.title}`}
                          checked={included}
                          disabled={row.alreadyInWorkspace}
                          onChange={() => toggleRow(row)}
                          type="checkbox"
                        />
                      </td>
                      <td>
                        <b>
                          <TitleWithBadges explicit={row.explicit}>{row.title}</TitleWithBadges>
                        </b>
                        {row.alreadyInWorkspace ? (
                          <small className={styles.inWorkspace}>in workspace</small>
                        ) : suggested ? (
                          <small className={styles.matchChip}>Match suggestion</small>
                        ) : null}
                        {row.artists.length > 0 ? (
                          <small className={styles.sub}>{row.artists.join(", ")}</small>
                        ) : null}
                      </td>
                      {ROLES.map(({ label, role }) => {
                        const available = row.roles.has(role);
                        return (
                          <td
                            aria-label={available ? `${label} available` : `${label} missing`}
                            key={role}
                          >
                            {available ? "✓" : "—"}
                          </td>
                        );
                      })}
                    </tr>
                    {showDecision && suggested ? (
                      <tr>
                        <td className={styles.decisionGutter} />
                        <td className={styles.decisionCell} colSpan={ROLES.length + 2}>
                          <div className={styles.decisionBox}>
                            <p className={styles.decisionTitle}>
                              Possible match with “{suggested.title}”
                            </p>
                            <p className={styles.decisionMeta}>
                              {missingRoleLabels
                                ? `Will add ${missingRoleLabels} to the existing track.`
                                : "The existing track already has every role."}
                            </p>
                            <div
                              aria-label={`Decision for ${row.title}`}
                              className={styles.decisionOptions}
                              role="radiogroup"
                            >
                              <label>
                                <input
                                  checked={row.decision !== "new"}
                                  name={`match-decision-${row.selectionKey}`}
                                  onChange={() => setDecision(row.selectionKey, "merge")}
                                  type="radio"
                                />
                                Merge into existing track
                              </label>
                              <label>
                                <input
                                  checked={row.decision === "new"}
                                  name={`match-decision-${row.selectionKey}`}
                                  onChange={() => setDecision(row.selectionKey, "new")}
                                  type="radio"
                                />
                                Create new track
                              </label>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className={styles.batchBar}>
          <button
            className={styles.redButton}
            disabled={addableCount === 0}
            onClick={addSelectedTracks}
            type="button"
          >
            {addLabel}
          </button>
          {ambiguousRows.length > 0 ? (
            <span className={styles.no}>
              ⚠ {ambiguousRows.length} possible match(es) need confirmation
            </span>
          ) : null}
          <span className={styles.no}>– means that format was not found for this edition.</span>
        </div>
      </>
    );
  };

  const renderTrackDetail = (
    detailId: string,
    title: string,
    explicit: boolean,
    candidates: SourceSearchCandidate[],
    sources: TrackSources,
    saving: TrackSourceRole | null,
    error: string | null,
    onSelect: (role: TrackSourceRole, candidate: SourceSearchCandidate) => void,
  ) => {
    const studioCandidates = sortCandidatesForRole(candidates, "studio");
    const studioSaved = sources.studio;
    const selectedStudio = studioCandidates.find(
      (candidate) =>
        studioSaved !== undefined &&
        candidate.provider === studioSaved.provider &&
        candidate.id === studioSaved.id,
    );
    const baseDuration = selectedStudio?.duration_ms ?? studioCandidates[0]?.duration_ms ?? 0;
    return (
      <>
        <h4>
          <TitleWithBadges explicit={explicit}>{title}</TitleWithBadges>
        </h4>
        {error ? <p className={styles.warn}>{error}</p> : null}
        <div className={styles.roles}>
          {ROLES.map(({ label, role }) => {
            const roleCandidates = sortCandidatesForRole(candidates, role);
            const selected = sources[role];
            const state = roleState(sources, role, roleCandidates);
            return (
              <section key={role}>
                <h2 className={styles.roleHeader}>{label}</h2>
                <p className={`${styles.state} ${state.className}`}>{state.label}</p>
                {selected ? (
                  <p className={styles.muted}>
                    Current: {providerDisplayName(providers, selected.provider)} · {selected.id}
                  </p>
                ) : null}
                {roleCandidates.length === 0 ? (
                  <p className={styles.no}>Nothing from the selected providers</p>
                ) : (
                  roleCandidates.map((candidate, index) => {
                    const isSelected =
                      selected?.provider === candidate.provider && selected?.id === candidate.id;
                    const mismatch =
                      role !== "studio" &&
                      baseDuration > 0 &&
                      candidate.duration_ms > 0 &&
                      Math.abs(candidate.duration_ms - baseDuration) > 500;
                    return (
                      <div
                        key={`${role}-${candidate.provider}-${candidate.id}-${candidate.variant}`}
                      >
                        <label
                          className={`${styles.card} ${isSelected ? styles.cardSelected : ""}`}
                        >
                          <input
                            checked={isSelected}
                            disabled={saving !== null}
                            name={`role-${role}-${detailId}`}
                            onChange={() => onSelect(role, candidate)}
                            type="radio"
                          />
                          <span>
                            <b>{providerDisplayName(providers, candidate.provider)}</b>
                            {index === 0 ? <em>Suggested</em> : null}
                            <small>
                              <TitleWithBadges explicit={candidate.explicit}>
                                {candidate.title}
                              </TitleWithBadges>
                            </small>
                            <small>{formatQuality(candidate.quality) || candidate.variant}</small>
                            <small>
                              {candidate.variant} · {formatDuration(candidate.duration_ms)}
                            </small>
                          </span>
                          {candidate.url ? (
                            <a
                              aria-label={`Open ${candidate.provider} page`}
                              href={candidate.url}
                              rel="noreferrer"
                              target="_blank"
                            >
                              ↗
                            </a>
                          ) : null}
                        </label>
                        {mismatch ? (
                          <p className={styles.alert}>
                            ⚠ {formatDuration(candidate.duration_ms)} vs Studio{" "}
                            {formatDuration(baseDuration)}. Subtractions may not line up.
                          </p>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </section>
            );
          })}
        </div>
      </>
    );
  };

  const renderDetail = () => {
    if (searching) {
      return <div className={styles.emptyState}>Searching…</div>;
    }
    if (selectedRelease) {
      return renderRelease();
    }
    if (selectedDraft) {
      const draftCandidates = candidatesForTrack(
        selectedDraft,
        selectedDraft.sources,
        selectedDraft.candidates,
      );
      return renderTrackDetail(
        `draft-${selectedDraft.id}`,
        selectedDraft.title,
        selectedDraft.explicit,
        draftCandidates,
        selectedDraft.sources,
        null,
        null,
        (role, candidate) => selectDraftCandidate(selectedDraft.id, role, candidate),
      );
    }
    if (selectedTrack) {
      const trackSources = currentSources(selectedTrack);
      return renderTrackDetail(
        `track-${selectedTrack.number.toString()}`,
        selectedTrack.title,
        selectedTrack.explicit,
        candidatesForTrack(selectedTrack, trackSources),
        trackSources,
        savingRole,
        saveError,
        (role, candidate) => {
          void saveCandidate(selectedTrack, role, candidate);
        },
      );
    }
    const emptyMessage =
      searchDone || workspace.tracks.length > 0 || draftTracks.length > 0
        ? "Open a track to see its candidates."
        : "Search results from all providers appear here.";
    return <div className={styles.emptyState}>{emptyMessage}</div>;
  };

  const workspaceTrackCount = workspace.tracks.length + draftTracks.length;

  const renderWorkspaceList = () => {
    if (workspaceTrackCount === 0) {
      return <p className={styles.no}>Nothing added yet</p>;
    }
    return (
      <>
        {workspace.tracks.map((track) => {
          const active =
            selectedTrack?.number === track.number && !selectedRelease && selectedDraftId === null;
          return (
            <div
              className={`${styles.mine} ${active ? styles.mineCurrent : ""}`}
              key={`track-${track.number.toString()}`}
            >
              <button
                aria-current={active ? "true" : undefined}
                aria-label={`Open ${track.title}`}
                className={styles.act}
                onClick={() => {
                  setSelectedReleaseKey(null);
                  setSelectedDraftId(null);
                  selectTrack(track.number);
                }}
                type="button"
              >
                <TitleWithBadges explicit={track.explicit}>{track.title}</TitleWithBadges>
                <small>{Object.keys(track.sources ?? {}).length}/3 sources</small>
              </button>
            </div>
          );
        })}
        {draftTracks.map((draft) => {
          const active = selectedDraftId === draft.id && !selectedRelease;
          return (
            <div className={`${styles.mine} ${active ? styles.mineCurrent : ""}`} key={draft.id}>
              <button
                aria-current={active ? "true" : undefined}
                aria-label={`Open ${draft.title}`}
                className={styles.act}
                onClick={() => {
                  setSelectedReleaseKey(null);
                  setSelectedDraftId(draft.id);
                  setRemoveDraftId(null);
                }}
                type="button"
              >
                <TitleWithBadges explicit={draft.explicit}>{draft.title}</TitleWithBadges>
                <small>{Object.keys(draft.sources).length}/3 sources</small>
              </button>
              <button
                aria-label={`Remove ${draft.title} from workspace`}
                onClick={() => {
                  if (removeDraftId === draft.id) {
                    setDraftTracks((current) => current.filter((track) => track.id !== draft.id));
                    setSelectedDraftId((current) => (current === draft.id ? null : current));
                    setRemoveDraftId(null);
                  } else {
                    setRemoveDraftId(draft.id);
                  }
                }}
                type="button"
              >
                {removeDraftId === draft.id ? "Remove?" : "×"}
              </button>
            </div>
          );
        })}
      </>
    );
  };

  const renderResultsList = () => {
    if (searching) {
      return <p className={styles.no}>Searching…</p>;
    }
    if (!searchDone) {
      return <p className={styles.no}>Search to see results.</p>;
    }
    if (releases.length === 0) {
      return <p className={styles.no}>No results for this search.</p>;
    }
    return releases.map((release) => {
      const groupRows = buildReleaseTrackGroups(release, albumDetails);
      const releaseTrackCount = Math.max(release.trackCount, groupRows.length);
      const summary = releaseDisplay(release, albumDetails);
      const candidateCount = release.albums.reduce(
        (total, album) => total + album.variants.length,
        0,
      );
      const providerNames = release.providers
        .map((provider) => providerDisplayName(providers, provider))
        .join(" · ");
      return (
        <button
          className={`${styles.act} ${styles.resultAct} ${
            selectedReleaseKey === release.key ? styles.actCurrent : ""
          }`}
          key={release.key}
          onClick={() => {
            setSelectedReleaseKey(release.key);
            setSelectedDraftId(null);
            setRowDecisions({});
          }}
          type="button"
        >
          <span className={styles.resultCover}>
            {summary.coverUrl ? (
              <img alt={`${release.album} cover`} src={summary.coverUrl} />
            ) : (
              <span aria-label={`${release.album} cover`} role="img">
                Cover
              </span>
            )}
          </span>
          <span className={styles.resultInfo}>
            <span className={styles.resultTitle}>
              <TitleWithBadges atmos={hasAtmosOnlyBadge(release)} explicit={release.explicit}>
                {release.album}
              </TitleWithBadges>
            </span>
            <small className={styles.resultMeta}>
              {summary.artist} · {summary.type} · {releaseTrackCount}{" "}
              {releaseTrackCount === 1 ? "track" : "tracks"} · {candidateCount}{" "}
              {candidateCount === 1 ? "candidate" : "candidates"}
            </small>
            <small className={styles.resultProviders}>{providerNames}</small>
          </span>
          <small className={styles.resultChevron}>›</small>
        </button>
      );
    });
  };

  return (
    <div className={styles.page}>
      <form className={styles.find} onSubmit={submitSearch}>
        <input
          aria-label="Search"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search a song or album"
          value={query}
        />
        <button
          aria-keyshortcuts="Control+B"
          aria-label="Toggle workspace and results panel"
          aria-pressed={sideOpen}
          onClick={() => setSideOpen((current) => !current)}
          title="Toggle workspace and results panel (Ctrl+B)"
          type="button"
        >
          <Icon icon={PanelLeft} />
        </button>
        <button className={styles.redButton} disabled={searching} type="submit">
          {searching ? "Searching…" : "Search"}
        </button>
      </form>
      {searchDone && !searching ? renderProviderBar() : null}
      <div aria-hidden="true" className={styles.divider} />
      <div className={styles.content}>
        <SidePanel
          ariaLabel="Resize workspace and results panel"
          open={sideOpen}
          side="left"
          storageKey="l16a.sources.panel-width"
        >
          <SplitPanel
            ariaLabel="Resize workspace and results"
            first={{
              bodyClassName: styles.listBody,
              children: renderWorkspaceList(),
              meta: workspaceTrackCount,
              onToggle: () => toggleSection("workspace"),
              open: sectionsOpen.workspace,
              title: "Workspace",
            }}
            second={{
              bodyClassName: styles.listBody,
              children: renderResultsList(),
              meta: searching ? 0 : releases.length,
              onToggle: () => toggleSection("results"),
              open: sectionsOpen.results,
              title: "Results",
            }}
            storageKey="l16a.sources.split"
          />
        </SidePanel>
        <section className={styles.detail}>{renderDetail()}</section>
      </div>
    </div>
  );
}
