import { PanelBottom, PanelLeft, PanelRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./App.module.css";
import {
  type AlbumSummary,
  channelRowId,
  fetchAlbum,
  fetchAlbums,
  fetchCatalog,
  fetchReview,
  parseChannelRowId,
  type ReviewAlbum,
  type ReviewCatalog,
  type ReviewComment,
  type ReviewFile,
  type ReviewState,
  type ReviewVariantState,
  type ReviewWorkspace,
  saveFinalVersion,
  saveReview,
  type TrackVersion,
} from "./api/review";
import { Icon } from "./components/icons/Icon";
import { LibraryPanel } from "./components/LibraryPanel/LibraryPanel";
import { NotesPanel, type ReviewSaveStatus } from "./components/NotesPanel/NotesPanel";
import { ThemeSwitcher } from "./components/ThemeSwitcher/ThemeSwitcher";
import { DEFAULT_TRACK_MIX_STATE, type TrackMixMap } from "./components/WorkspacePanel/trackMix";
import { WorkspacePanel } from "./components/WorkspacePanel/WorkspacePanel";
import {
  defaultWorkspaceFiles,
  defaultWorkspaceName,
  filterCatalog,
  REVIEW_VARIANTS,
  type ReviewVariant,
} from "./lib/catalog";
import { ThemeProvider } from "./theme/ThemeProvider";

interface WorkspaceRow {
  fileId: string;
  mute: boolean;
  solo: boolean;
  gain: number;
  balance: number;
}

interface WorkspaceTab {
  id: string;
  name: string;
  rows: WorkspaceRow[];
}

function baseName(path: string): string {
  return path.split(/[/]/).pop() ?? path;
}

function normalizeFinalLabel(label: string): string {
  return label.trim().toUpperCase();
}

function createEmptyWorkspaces(): Record<ReviewVariant, WorkspaceTab[]> {
  const result = {} as Record<ReviewVariant, WorkspaceTab[]>;
  for (const variant of REVIEW_VARIANTS) {
    result[variant] = [];
  }
  return result;
}

function createEmptyActiveIds(): Record<ReviewVariant, string> {
  const result = {} as Record<ReviewVariant, string>;
  for (const variant of REVIEW_VARIANTS) {
    result[variant] = "";
  }
  return result;
}

function defaultRows(fileIds: string[]): WorkspaceRow[] {
  return fileIds.map((fileId) => ({ ...DEFAULT_TRACK_MIX_STATE, fileId }));
}

function createInitialWorkspaces(catalog: ReviewCatalog): Record<ReviewVariant, WorkspaceTab[]> {
  const result = {} as Record<ReviewVariant, WorkspaceTab[]>;
  for (const variant of REVIEW_VARIANTS) {
    const files = defaultWorkspaceFiles(catalog, variant);
    result[variant] = [
      {
        id: `${variant}-1`,
        name: defaultWorkspaceName(variant),
        rows: defaultRows(files.map((file) => file.id)),
      },
    ];
  }
  return result;
}

function workspacesToReview(workspaces: WorkspaceTab[]): ReviewWorkspace[] {
  return workspaces.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    rows: workspace.rows.map((row) => ({
      balance: row.balance,
      file_id: row.fileId,
      gain: row.gain,
      mute: row.mute,
      solo: row.solo,
    })),
  }));
}

function reviewWorkspacesToTabs(
  saved: ReviewWorkspace[],
  knownFileIds: ReadonlySet<string>,
): WorkspaceTab[] {
  return saved.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    rows: workspace.rows
      .filter((row) => knownFileIds.has(row.file_id))
      .map((row) => ({
        balance: row.balance,
        fileId: row.file_id,
        gain: row.gain,
        mute: row.mute,
        solo: row.solo,
      })),
  }));
}

function isMultichannelInput(file: ReviewFile): boolean {
  return (
    file.area === "input" &&
    !file.channel &&
    file.channels !== null &&
    file.channels !== undefined &&
    file.channels > 2
  );
}

function expandChannelInput(file: ReviewFile): ReviewFile[] {
  if (!isMultichannelInput(file)) {
    return [file];
  }
  const channelCount = file.channels ?? 0;
  return Array.from({ length: channelCount }, (_, index) => {
    const channel = index + 1;
    return {
      ...file,
      channel: {
        channel,
        channelCount,
        sourceFileId: file.id,
        sourceName: file.name,
      },
      channels: 1,
      id: channelRowId(file.id, channel),
    };
  });
}

function catalogFiles(catalog: ReviewCatalog): ReviewFile[] {
  const inputs: ReviewFile[] = [];
  for (const file of catalog.inputs) {
    inputs.push(file);
    if (isMultichannelInput(file)) {
      inputs.push(...expandChannelInput(file));
    }
  }
  return [...inputs, ...catalog.outputs];
}

function hydrateWorkspaces(
  catalog: ReviewCatalog,
  state: ReviewState,
  project: string,
): {
  workspaces: Record<ReviewVariant, WorkspaceTab[]>;
  activeIds: Record<ReviewVariant, string>;
} {
  const knownFileIds = new Set(catalogFiles(catalog).map((file) => file.id));
  const defaults = createInitialWorkspaces(catalog);
  const workspaces = {} as Record<ReviewVariant, WorkspaceTab[]>;
  const activeIds = {} as Record<ReviewVariant, string>;
  const savedTrack = state.tracks[project];
  for (const variant of REVIEW_VARIANTS) {
    const saved = savedTrack?.variants[variant]?.workspaces ?? [];
    const hydrated = reviewWorkspacesToTabs(saved, knownFileIds);
    const list = hydrated.length > 0 ? hydrated : (defaults[variant] ?? []);
    workspaces[variant] = list;
    activeIds[variant] = list[0]?.id ?? "";
  }
  return { activeIds, workspaces };
}

function updateVariantWorkspaces(
  state: ReviewState,
  project: string,
  workspacesByVariant: Record<ReviewVariant, WorkspaceTab[]>,
): ReviewState {
  const track = state.tracks[project] ?? { variants: {} };
  const variants: Record<string, ReviewVariantState> = { ...track.variants };
  for (const variant of REVIEW_VARIANTS) {
    const existing = variants[variant] ?? { comments: [] };
    variants[variant] = {
      ...existing,
      workspaces: workspacesToReview(workspacesByVariant[variant] ?? []),
    };
  }
  return {
    tracks: {
      ...state.tracks,
      [project]: { variants },
    },
    version: state.version,
  };
}

function activeMixFromWorkspace(workspace: WorkspaceTab | undefined): TrackMixMap {
  const mix: TrackMixMap = {};
  for (const row of workspace?.rows ?? []) {
    mix[row.fileId] = {
      balance: row.balance,
      gain: row.gain,
      mute: row.mute,
      solo: row.solo,
    };
  }
  return mix;
}

function emptyReviewState(): ReviewState {
  return { tracks: {}, version: 1 };
}

function newCommentId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString()}-${Math.random().toString(36).slice(2)}`;
}

function ReviewShell() {
  const [albums, setAlbums] = useState<AlbumSummary[] | null>(null);
  const [albumSlug, setAlbumSlug] = useState("");
  const [album, setAlbum] = useState<ReviewAlbum | null>(null);
  const [trackNumber, setTrackNumber] = useState<number | null>(null);
  const [catalog, setCatalog] = useState<ReviewCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [activeVariant, setActiveVariant] = useState<ReviewVariant>("Instrumental");
  const [workspacesByVariant, setWorkspacesByVariant] =
    useState<Record<ReviewVariant, WorkspaceTab[]>>(createEmptyWorkspaces);
  const [activeWorkspaceByVariant, setActiveWorkspaceByVariant] =
    useState<Record<ReviewVariant, string>>(createEmptyActiveIds);
  const [showLibrary, setShowLibrary] = useState(true);
  const [showSubtract, setShowSubtract] = useState(true);
  const [showNotes, setShowNotes] = useState(true);
  const [reviewState, setReviewState] = useState<ReviewState | null>(null);
  const [reviewSaveStatus, setReviewSaveStatus] = useState<ReviewSaveStatus>("idle");
  const [selectedTime, setSelectedTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ time: number; token: number } | null>(null);
  const seekTokenRef = useRef(0);
  const reviewStateRef = useRef<ReviewState | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveTokenRef = useRef(0);
  const hydratedKeyRef = useRef<string | null>(null);
  const hydratedWorkspacesRef = useRef<Record<ReviewVariant, WorkspaceTab[]> | null>(null);

  const applyReviewState = useCallback((next: ReviewState | null) => {
    reviewStateRef.current = next;
    setReviewState(next);
  }, []);

  const scheduleReviewSave = useCallback(
    (slug: string, next: ReviewState, immediate = false) => {
      setReviewSaveStatus("saving");
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const run = () => {
        saveTimerRef.current = null;
        const token = ++saveTokenRef.current;
        saveReview(slug, next)
          .then((saved) => {
            if (token !== saveTokenRef.current) {
              return;
            }
            applyReviewState(saved);
            setReviewSaveStatus("saved");
          })
          .catch(() => {
            if (token === saveTokenRef.current) {
              setReviewSaveStatus("error");
            }
          });
      };
      if (immediate) {
        run();
      } else {
        saveTimerRef.current = window.setTimeout(run, 350);
      }
    },
    [applyReviewState],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.shiftKey) {
        return;
      }
      const primary = event.ctrlKey || event.metaKey;
      const altOnly = event.altKey && !primary;
      let action: "library" | "notes" | "subtract" | null = null;
      if ((primary && !event.altKey) || altOnly) {
        if (event.code === "KeyN") {
          action = "notes";
        } else if (event.code === "KeyJ") {
          action = "subtract";
        } else if (primary && event.code === "KeyB") {
          action = "library";
        }
      }
      if (!action) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (action === "library") {
        setShowLibrary((value) => !value);
      } else if (action === "notes") {
        setShowNotes((value) => !value);
      } else {
        setShowSubtract((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAlbums()
      .then((items) => {
        if (cancelled) {
          return;
        }
        setAlbums(items);
        setAlbumSlug(items[0]?.slug ?? "");
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setAlbums([]);
          setError(reason instanceof Error ? reason.message : "Could not load albums");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!albumSlug) {
      setAlbum(null);
      applyReviewState(null);
      return;
    }
    let cancelled = false;
    setAlbum(null);
    setTrackNumber(null);
    applyReviewState(null);
    setReviewSaveStatus("idle");
    fetchReview(albumSlug)
      .then((loaded) => {
        if (!cancelled) {
          applyReviewState(loaded);
        }
      })
      .catch(() => {
        if (!cancelled) {
          applyReviewState(emptyReviewState());
          setReviewSaveStatus("error");
        }
      });
    fetchAlbum(albumSlug)
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        setAlbum(loaded);
        setTrackNumber(loaded.tracks[0]?.number ?? null);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "Could not load album");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [albumSlug, applyReviewState]);

  const selectedTrack = album?.tracks.find((track) => track.number === trackNumber) ?? null;
  const finalVersionByVariant = useMemo(() => {
    const map = new Map<string, TrackVersion>();
    for (const version of selectedTrack?.versions ?? []) {
      const key = normalizeFinalLabel(version.label);
      if (!map.has(key)) {
        map.set(key, version);
      }
    }
    return map;
  }, [selectedTrack]);
  const activeFinalVersion = finalVersionByVariant.get(normalizeFinalLabel(activeVariant)) ?? null;
  const finalFileId =
    activeFinalVersion && catalog
      ? (catalog.outputs.find((file) => file.name === baseName(activeFinalVersion.audio))?.id ??
        null)
      : null;

  useEffect(() => {
    if (!selectedTrack) {
      setCatalog(null);
      return;
    }
    let cancelled = false;
    const project = selectedTrack.project;
    hydratedKeyRef.current = null;
    hydratedWorkspacesRef.current = null;
    setCatalog(null);
    setFilter("");
    setSelectedTime(0);
    setSeekRequest(null);
    setWorkspacesByVariant(createEmptyWorkspaces());
    setActiveWorkspaceByVariant(createEmptyActiveIds());
    fetchCatalog(project)
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        setCatalog(loaded);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "Could not load catalog");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTrack]);

  useEffect(() => {
    if (!catalog || !reviewState || !selectedTrack || !albumSlug) {
      return;
    }
    const key = `${albumSlug}|${selectedTrack.project}`;
    if (hydratedKeyRef.current === key) {
      return;
    }
    const hydrated = hydrateWorkspaces(catalog, reviewState, selectedTrack.project);
    hydratedKeyRef.current = key;
    hydratedWorkspacesRef.current = hydrated.workspaces;
    setWorkspacesByVariant(hydrated.workspaces);
    setActiveWorkspaceByVariant(hydrated.activeIds);
  }, [albumSlug, catalog, reviewState, selectedTrack]);

  useEffect(() => {
    if (
      !selectedTrack ||
      !albumSlug ||
      hydratedKeyRef.current !== `${albumSlug}|${selectedTrack.project}`
    ) {
      return;
    }
    if (workspacesByVariant === hydratedWorkspacesRef.current) {
      return;
    }
    const current = reviewStateRef.current ?? emptyReviewState();
    const next = updateVariantWorkspaces(current, selectedTrack.project, workspacesByVariant);
    if (next === current) {
      return;
    }
    applyReviewState(next);
    scheduleReviewSave(albumSlug, next);
  }, [albumSlug, applyReviewState, scheduleReviewSave, selectedTrack, workspacesByVariant]);

  const filesById = useMemo(() => {
    const map = new Map<string, ReviewFile>();
    if (catalog) {
      for (const file of catalogFiles(catalog)) {
        map.set(file.id, file);
      }
    }
    return map;
  }, [catalog]);

  const activeWorkspace =
    (workspacesByVariant[activeVariant] ?? []).find(
      (workspace) => workspace.id === activeWorkspaceByVariant[activeVariant],
    ) ?? workspacesByVariant[activeVariant]?.[0];

  const activeFiles = useMemo(
    () =>
      (activeWorkspace?.rows ?? [])
        .map((row) => filesById.get(row.fileId))
        .filter((file): file is ReviewFile => file !== undefined),
    [activeWorkspace, filesById],
  );

  const activeMix = useMemo(() => activeMixFromWorkspace(activeWorkspace), [activeWorkspace]);

  const activeWorkspaceFileIds = useMemo(() => {
    const ids = new Set<string>();
    for (const file of activeFiles) {
      ids.add(file.id);
      if (file.channel) {
        ids.add(file.channel.sourceFileId);
      }
    }
    return ids;
  }, [activeFiles]);

  const filteredCatalog = useMemo(
    () => (catalog ? filterCatalog(catalog, filter) : null),
    [catalog, filter],
  );

  const activeComments: ReviewComment[] =
    (selectedTrack && reviewState
      ? reviewState.tracks[selectedTrack.project]?.variants[activeVariant]?.comments
      : undefined) ?? [];

  const addComment = (text: string, timeSeconds: number) => {
    if (!selectedTrack || !albumSlug) {
      return;
    }
    const current = reviewStateRef.current ?? emptyReviewState();
    const project = selectedTrack.project;
    const trackState = current.tracks[project] ?? { variants: {} };
    const variantState = trackState.variants[activeVariant] ?? { comments: [] };
    const comment: ReviewComment = {
      id: newCommentId(),
      text,
      time_seconds: timeSeconds,
    };
    const next: ReviewState = {
      tracks: {
        ...current.tracks,
        [project]: {
          variants: {
            ...trackState.variants,
            [activeVariant]: {
              ...variantState,
              comments: [...variantState.comments, comment],
            },
          },
        },
      },
      version: current.version,
    };
    applyReviewState(next);
    scheduleReviewSave(albumSlug, next, true);
  };

  const updateActiveComments = (update: (comments: ReviewComment[]) => ReviewComment[]) => {
    if (!selectedTrack || !albumSlug) {
      return;
    }
    const current = reviewStateRef.current ?? emptyReviewState();
    const project = selectedTrack.project;
    const trackState = current.tracks[project] ?? { variants: {} };
    const variantState = trackState.variants[activeVariant] ?? { comments: [] };
    const next: ReviewState = {
      tracks: {
        ...current.tracks,
        [project]: {
          variants: {
            ...trackState.variants,
            [activeVariant]: {
              ...variantState,
              comments: update(variantState.comments),
            },
          },
        },
      },
      version: current.version,
    };
    applyReviewState(next);
    scheduleReviewSave(albumSlug, next, true);
  };

  const editComment = (commentId: string, text: string) => {
    updateActiveComments((comments) =>
      comments.map((comment) => (comment.id === commentId ? { ...comment, text } : comment)),
    );
  };

  const deleteComment = (commentId: string) => {
    updateActiveComments((comments) => comments.filter((comment) => comment.id !== commentId));
  };

  const selectCommentTime = (timeSeconds: number) => {
    seekTokenRef.current += 1;
    setSeekRequest({ time: timeSeconds, token: seekTokenRef.current });
  };

  const addFileToWorkspace = (file: ReviewFile) => {
    setWorkspacesByVariant((current) => {
      const list = current[activeVariant];
      const activeId = activeWorkspaceByVariant[activeVariant];
      const index = Math.max(
        0,
        list.findIndex((workspace) => workspace.id === activeId),
      );
      const workspace = list[index];
      if (!workspace) {
        return current;
      }
      const additions = expandChannelInput(file).filter(
        (item) => !workspace.rows.some((row) => row.fileId === item.id),
      );
      if (additions.length === 0) {
        return current;
      }
      const nextList = [...list];
      nextList[index] = {
        ...workspace,
        rows: [
          ...workspace.rows,
          ...additions.map((item) => ({
            balance: 0,
            fileId: item.id,
            gain: 0,
            mute: false,
            solo: false,
          })),
        ],
      };
      return { ...current, [activeVariant]: nextList };
    });
  };

  const addFileById = (fileId: string) => {
    const file = filesById.get(fileId);
    if (file) {
      addFileToWorkspace(file);
    }
  };

  const removeChannelGroup = (sourceFileId: string) => {
    setWorkspacesByVariant((current) => {
      const list = current[activeVariant];
      const activeId = activeWorkspaceByVariant[activeVariant];
      const index = Math.max(
        0,
        list.findIndex((workspace) => workspace.id === activeId),
      );
      const workspace = list[index];
      if (!workspace) {
        return current;
      }
      const rows = workspace.rows.filter(
        (row) => parseChannelRowId(row.fileId).fileId !== sourceFileId,
      );
      if (rows.length === workspace.rows.length) {
        return current;
      }
      const nextList = [...list];
      nextList[index] = { ...workspace, rows };
      return { ...current, [activeVariant]: nextList };
    });
  };

  const removeFileFromWorkspace = (fileId: string) => {
    setWorkspacesByVariant((current) => {
      const list = current[activeVariant];
      const activeId = activeWorkspaceByVariant[activeVariant];
      const index = Math.max(
        0,
        list.findIndex((workspace) => workspace.id === activeId),
      );
      const workspace = list[index];
      if (!workspace) {
        return current;
      }
      const nextList = [...list];
      nextList[index] = {
        ...workspace,
        rows: workspace.rows.filter((row) => row.fileId !== fileId),
      };
      return { ...current, [activeVariant]: nextList };
    });
  };

  const updateActiveMix = (mix: TrackMixMap) => {
    setWorkspacesByVariant((current) => {
      const list = current[activeVariant] ?? [];
      const activeId = activeWorkspaceByVariant[activeVariant];
      const index = Math.max(
        0,
        list.findIndex((workspace) => workspace.id === activeId),
      );
      const workspace = list[index];
      if (!workspace) {
        return current;
      }
      let changed = false;
      const rows = workspace.rows.map((row) => {
        const state = mix[row.fileId];
        if (!state) {
          return row;
        }
        if (
          row.mute === state.mute &&
          row.solo === state.solo &&
          row.gain === state.gain &&
          row.balance === state.balance
        ) {
          return row;
        }
        changed = true;
        return {
          ...row,
          balance: state.balance,
          gain: state.gain,
          mute: state.mute,
          solo: state.solo,
        };
      });
      if (!changed) {
        return current;
      }
      const nextList = [...list];
      nextList[index] = { ...workspace, rows };
      return { ...current, [activeVariant]: nextList };
    });
  };

  const selectFinalVersion = (fileId: string | null) => {
    if (!selectedTrack || !albumSlug) {
      return;
    }
    setReviewSaveStatus("saving");
    saveFinalVersion(albumSlug, selectedTrack.number, activeVariant, fileId)
      .then((updated) => {
        setAlbum(updated);
        setReviewSaveStatus("saved");
      })
      .catch(() => {
        setReviewSaveStatus("error");
      });
  };

  const newWorkspace = () => {
    const list = workspacesByVariant[activeVariant] ?? [];
    const created: WorkspaceTab = {
      id: `${activeVariant}-${(list.length + 1).toString()}-${Date.now().toString()}`,
      name: `Workspace ${(list.length + 1).toString()}`,
      rows: [],
    };
    setWorkspacesByVariant((current) => ({
      ...current,
      [activeVariant]: [...(current[activeVariant] ?? []), created],
    }));
    setActiveWorkspaceByVariant((ids) => ({
      ...ids,
      [activeVariant]: created.id,
    }));
  };

  const removeWorkspace = (workspaceId: string) => {
    const list = workspacesByVariant[activeVariant] ?? [];
    if (list.length <= 1) {
      return;
    }
    const nextList = list.filter((workspace) => workspace.id !== workspaceId);
    setWorkspacesByVariant((current) => ({
      ...current,
      [activeVariant]: nextList,
    }));
    if (activeWorkspaceByVariant[activeVariant] === workspaceId) {
      setActiveWorkspaceByVariant((ids) => ({
        ...ids,
        [activeVariant]: nextList[0]?.id ?? "",
      }));
    }
  };

  const renameWorkspace = (workspaceId: string, name: string) => {
    setWorkspacesByVariant((current) => ({
      ...current,
      [activeVariant]: (current[activeVariant] ?? []).map((workspace) =>
        workspace.id === workspaceId ? { ...workspace, name } : workspace,
      ),
    }));
  };

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <span className={styles.brand}>l16a</span>
          <div>
            <h1 className={styles.title}>{selectedTrack?.title ?? "Review workspace"}</h1>
            <p className={styles.subtitle}>
              {album ? `${album.artist} · ${album.album}` : "review workspace"}
            </p>
          </div>
        </div>
        <div className={styles.headerControls}>
          <select
            aria-label="Album"
            className={styles.headerSelect}
            disabled={!albums || albums.length === 0}
            onChange={(event) => setAlbumSlug(event.target.value)}
            value={albumSlug}
          >
            {(albums ?? []).map((item) => (
              <option key={item.slug} value={item.slug}>
                {item.artist} — {item.album}
              </option>
            ))}
          </select>
          <select
            aria-label="Track"
            className={styles.headerSelect}
            disabled={!album}
            onChange={(event) => setTrackNumber(Number(event.target.value))}
            value={trackNumber ?? ""}
          >
            {(album?.tracks ?? []).map((track) => (
              <option key={track.number} value={track.number}>
                {String(track.number).padStart(2, "0")} — {track.title}
              </option>
            ))}
          </select>
          <ThemeSwitcher />
          <button
            aria-label="Toggle library"
            aria-pressed={showLibrary}
            className={`${styles.panelToggle} ${showLibrary ? styles.panelToggleActive : ""}`}
            onClick={() => setShowLibrary((value) => !value)}
            title="Toggle library"
            type="button"
          >
            <Icon icon={PanelLeft} />
          </button>
          <button
            aria-label="Toggle subtract"
            aria-pressed={showSubtract}
            className={`${styles.panelToggle} ${showSubtract ? styles.panelToggleActive : ""}`}
            onClick={() => setShowSubtract((value) => !value)}
            title="Toggle subtract"
            type="button"
          >
            <Icon icon={PanelBottom} />
          </button>
          <button
            aria-label="Toggle notes"
            aria-pressed={showNotes}
            className={`${styles.panelToggle} ${showNotes ? styles.panelToggleActive : ""}`}
            onClick={() => setShowNotes((value) => !value)}
            title="Toggle notes"
            type="button"
          >
            <Icon icon={PanelRight} />
          </button>
        </div>
      </header>

      <nav aria-label="Variants" className={styles.variantTabs}>
        {REVIEW_VARIANTS.map((variant) => {
          const active = variant === activeVariant;
          const hasFinal = finalVersionByVariant.has(normalizeFinalLabel(variant));
          return (
            <button
              aria-pressed={active}
              className={`${styles.variantTab} ${active ? styles.variantTabActive : ""}`}
              key={variant}
              onClick={() => setActiveVariant(variant)}
              type="button"
            >
              <span>{variant}</span>
              <small>{hasFinal ? "Final set" : "No final yet"}</small>
            </button>
          );
        })}
      </nav>

      {error ? <div className={styles.error}>{error}</div> : null}

      <main
        className={`${styles.appMain} ${showLibrary ? "" : styles.noLibrary} ${showNotes ? "" : styles.noNotes}`}
      >
        <div className={styles.libraryPanel} hidden={!showLibrary}>
          {filteredCatalog ? (
            <LibraryPanel
              filter={filter}
              inputs={filteredCatalog.inputs}
              onAddFile={addFileToWorkspace}
              onFilterChange={setFilter}
              outputs={filteredCatalog.outputs}
              workspaceIds={activeWorkspaceFileIds}
            />
          ) : (
            <div className={styles.panelNote}>Loading library...</div>
          )}
        </div>
        <WorkspacePanel
          activeWorkspaceId={activeWorkspaceByVariant[activeVariant] ?? ""}
          files={activeFiles}
          finalFileId={finalFileId}
          onDropFileId={addFileById}
          onMixChange={updateActiveMix}
          onNewWorkspace={newWorkspace}
          onRemoveFile={removeFileFromWorkspace}
          onRemoveGroup={removeChannelGroup}
          onRemoveWorkspace={removeWorkspace}
          onRenameWorkspace={renameWorkspace}
          onSelectionTimeChange={setSelectedTime}
          onSelectWorkspace={(id) => {
            setActiveWorkspaceByVariant((ids) => ({
              ...ids,
              [activeVariant]: id,
            }));
          }}
          onSetFinal={selectFinalVersion}
          savedMix={activeMix}
          seekRequest={seekRequest}
          showSubtract={showSubtract}
          variant={activeVariant}
          workspaces={workspacesByVariant[activeVariant] ?? []}
        />
        <NotesPanel
          comments={activeComments}
          finalVersion={activeFinalVersion}
          hidden={!showNotes}
          key={`${selectedTrack?.project ?? ""}-${activeVariant}`}
          onAddComment={addComment}
          onDeleteComment={deleteComment}
          onEditComment={editComment}
          onSelectComment={selectCommentTime}
          saveStatus={reviewSaveStatus}
          selectedTime={selectedTime}
          variant={activeVariant}
        />
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ReviewShell />
    </ThemeProvider>
  );
}
