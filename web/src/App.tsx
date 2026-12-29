import { PanelLeft, PanelRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from "react-router";
import styles from "./App.module.css";
import {
  type AlbumSummary,
  channelRowId,
  createSubtraction,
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
  SubtractionRequestError,
  saveFinalVersion,
  saveReview,
  type TrackVersion,
} from "./api/review";
import { Icon } from "./components/icons/Icon";
import { LibraryPanel } from "./components/LibraryPanel/LibraryPanel";
import { type ReviewSaveStatus, RightPanel } from "./components/RightPanel/RightPanel";
import { ThemeSwitcher } from "./components/ThemeSwitcher/ThemeSwitcher";
import { DEFAULT_TRACK_MIX_STATE, type TrackMixMap } from "./components/WorkspacePanel/trackMix";
import { WorkspacePanel } from "./components/WorkspacePanel/WorkspacePanel";
import {
  defaultWorkspaceFiles,
  defaultWorkspaceName,
  filterCatalog,
  modelInfo,
  REVIEW_VARIANTS,
  type ReviewVariant,
  trackDisplayLabel,
} from "./lib/catalog";
import {
  parseTrackNumber,
  parseVariantSlug,
  resolveWorkspaceIndex,
  reviewPath,
  workspacePath,
  workspaceRouteSlugs,
} from "./lib/routes";
import {
  automaticFormulaName,
  dedupeFormulas,
  formulaScopeKey,
  formulasHaveSameExpression,
  loadFormulas,
  newFormulaId,
  type SubtractionFormula,
  saveFormulas,
  type VirtualSubtraction,
  validateSubtraction,
} from "./lib/subtractions";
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

interface PanelVisibility {
  library: boolean;
  notes: boolean;
  right: boolean;
  subtract: boolean;
}

const PANELS_STORAGE_KEY = "l16a.review.panels";
const DEFAULT_PANELS: PanelVisibility = {
  library: true,
  notes: true,
  right: true,
  subtract: true,
};

function readStoredPanels(): PanelVisibility {
  try {
    const raw = window.localStorage.getItem(PANELS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_PANELS;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return DEFAULT_PANELS;
    }
    const data = parsed as Record<string, unknown>;
    const notes = typeof data.notes === "boolean" ? data.notes : DEFAULT_PANELS.notes;
    const subtract = typeof data.subtract === "boolean" ? data.subtract : DEFAULT_PANELS.subtract;
    return {
      library: typeof data.library === "boolean" ? data.library : DEFAULT_PANELS.library,
      notes: notes || !subtract,
      right: typeof data.right === "boolean" ? data.right : DEFAULT_PANELS.right,
      subtract: subtract || !notes,
    };
  } catch {
    return DEFAULT_PANELS;
  }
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

function defaultRows(fileIds: string[]): WorkspaceRow[] {
  return fileIds.map((fileId) => ({ ...DEFAULT_TRACK_MIX_STATE, fileId }));
}

function createInitialWorkspaces(catalog: ReviewCatalog): Record<ReviewVariant, WorkspaceTab[]> {
  const result = {} as Record<ReviewVariant, WorkspaceTab[]>;
  for (const variant of REVIEW_VARIANTS) {
    const files = defaultWorkspaceFiles(catalog, variant);
    result[variant] = [
      {
        id: "workspace-1",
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
): Record<ReviewVariant, WorkspaceTab[]> {
  const knownFileIds = new Set(catalogFiles(catalog).map((file) => file.id));
  const defaults = createInitialWorkspaces(catalog);
  const workspaces = {} as Record<ReviewVariant, WorkspaceTab[]>;
  const savedTrack = state.tracks[project];
  for (const variant of REVIEW_VARIANTS) {
    const saved = savedTrack?.variants[variant]?.workspaces ?? [];
    const hydrated = reviewWorkspacesToTabs(saved, knownFileIds);
    workspaces[variant] = hydrated.length > 0 ? hydrated : (defaults[variant] ?? []);
  }
  return workspaces;
}

function nextWorkspaceId(workspaces: WorkspaceTab[]): string {
  const ids = new Set(workspaces.map((workspace) => workspace.id));
  let index = 1;
  while (ids.has(`workspace-${index.toString()}`)) {
    index += 1;
  }
  return `workspace-${index.toString()}`;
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
  const navigate = useNavigate();
  const params = useParams();
  const albumSlug = params.albumSlug ?? "";
  const routeTrackNumber = parseTrackNumber(params.trackNumber);
  const routeVariant = parseVariantSlug(params.variantSlug);
  const workspaceSlugParam = params.workspaceSlug;
  const activeVariant = routeVariant ?? "Instrumental";
  const [albums, setAlbums] = useState<AlbumSummary[] | null>(null);
  const [album, setAlbum] = useState<ReviewAlbum | null>(null);
  const [catalog, setCatalog] = useState<ReviewCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [workspacesByVariant, setWorkspacesByVariant] =
    useState<Record<ReviewVariant, WorkspaceTab[]>>(createEmptyWorkspaces);
  const [panels, setPanels] = useState<PanelVisibility>(readStoredPanels);
  const showLibrary = panels.library;
  const showRight = panels.right;
  const notesOpen = panels.notes;
  const subtractOpen = panels.subtract;
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [selectedCommentIds, setSelectedCommentIds] = useState<string[]>([]);
  const [selectionRequest, setSelectionRequest] = useState<{
    fileId: string;
    token: number;
  } | null>(null);
  const selectionTokenRef = useRef(0);
  const [subtraction, setSubtraction] = useState<{ add: string[]; subtract: string[] }>({
    add: [],
    subtract: [],
  });
  const [formulas, setFormulas] = useState<SubtractionFormula[]>([]);
  const [editingFormulaId, setEditingFormulaId] = useState<string | null>(null);
  const [subtractionBusy, setSubtractionBusy] = useState(false);
  const [subtractionError, setSubtractionError] = useState<string | null>(null);
  const [subtractionErrorTermId, setSubtractionErrorTermId] = useState<string | null>(null);
  const clearSubtractionError = useCallback(() => {
    setSubtractionError(null);
    setSubtractionErrorTermId(null);
  }, []);
  const [virtualRows, setVirtualRows] = useState<VirtualSubtraction[]>([]);
  const subtractionAbortRef = useRef<AbortController | null>(null);
  const [reviewState, setReviewState] = useState<ReviewState | null>(null);
  const [reviewSaveStatus, setReviewSaveStatus] = useState<ReviewSaveStatus>("idle");
  const [selectedTime, setSelectedTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ time: number; token: number } | null>(null);
  const seekTokenRef = useRef(0);
  const reviewStateRef = useRef<ReviewState | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveTokenRef = useRef(0);
  const saveInFlightRef = useRef(false);
  const pendingSaveRef = useRef<{ slug: string; next: ReviewState } | null>(null);
  const hydratedKeyRef = useRef<string | null>(null);
  const hydratedWorkspacesRef = useRef<Record<ReviewVariant, WorkspaceTab[]> | null>(null);
  const pendingHydrationRef = useRef<Record<ReviewVariant, WorkspaceTab[]> | null>(null);
  const lastActiveWorkspaceIdRef = useRef("");

  const applyReviewState = useCallback((next: ReviewState | null) => {
    reviewStateRef.current = next;
    setReviewState(next);
  }, []);

  const runReviewSave = useCallback(
    function run(slug: string, next: ReviewState) {
      const token = ++saveTokenRef.current;
      saveInFlightRef.current = true;
      saveReview(slug, next)
        .then((saved) => {
          if (token !== saveTokenRef.current) {
            return;
          }
          saveInFlightRef.current = false;
          const pending = pendingSaveRef.current;
          if (pending) {
            pendingSaveRef.current = null;
            run(pending.slug, pending.next);
            return;
          }
          applyReviewState(saved);
          setReviewSaveStatus("saved");
        })
        .catch(() => {
          if (token !== saveTokenRef.current) {
            return;
          }
          saveInFlightRef.current = false;
          const pending = pendingSaveRef.current;
          if (pending) {
            pendingSaveRef.current = null;
            run(pending.slug, pending.next);
            return;
          }
          setReviewSaveStatus("error");
        });
    },
    [applyReviewState],
  );

  const scheduleReviewSave = useCallback(
    (slug: string, next: ReviewState, immediate = false) => {
      setReviewSaveStatus("saving");
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (saveInFlightRef.current) {
        pendingSaveRef.current = { next, slug };
        return;
      }
      const send = () => {
        saveTimerRef.current = null;
        runReviewSave(slug, next);
      };
      if (immediate) {
        send();
      } else {
        saveTimerRef.current = window.setTimeout(send, 350);
      }
    },
    [runReviewSave],
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(PANELS_STORAGE_KEY, JSON.stringify(panels));
    } catch {
      // Storage can be unavailable in private or restricted contexts.
    }
  }, [panels]);

  const togglePanel = useCallback((panel: keyof PanelVisibility) => {
    setPanels((current) => ({ ...current, [panel]: !current[panel] }));
  }, []);

  const toggleSection = useCallback((section: "notes" | "subtract") => {
    setPanels((current) => {
      const other = section === "notes" ? "subtract" : "notes";
      if (!current.right || !current[section]) {
        return { ...current, [section]: true, right: true };
      }
      return { ...current, [section]: false, [other]: true, right: true };
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.shiftKey) {
        return;
      }
      const primary = event.ctrlKey || event.metaKey;
      const altOnly = event.altKey && !primary;
      if (primary && !event.altKey && event.code === "KeyB") {
        event.preventDefault();
        event.stopPropagation();
        togglePanel("library");
        return;
      }
      if (altOnly && event.code === "KeyN") {
        event.preventDefault();
        event.stopPropagation();
        toggleSection("notes");
        return;
      }
      if (altOnly && event.code === "KeyJ") {
        event.preventDefault();
        event.stopPropagation();
        toggleSection("subtract");
        return;
      }
      if (altOnly && event.code === "KeyR") {
        event.preventDefault();
        event.stopPropagation();
        togglePanel("right");
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [togglePanel, toggleSection]);

  useEffect(() => {
    let cancelled = false;
    fetchAlbums()
      .then((items) => {
        if (!cancelled) {
          setAlbums(items);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setAlbums([]);
          setError(
            (current) =>
              current ?? (reason instanceof Error ? reason.message : "Could not load albums"),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (albums && !albumSlug && albums.length > 0) {
      const first = albums[0];
      if (first) {
        navigate(reviewPath(first.slug, 1, "Instrumental"), { replace: true });
      }
    }
  }, [albumSlug, albums, navigate]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      saveTokenRef.current += 1;
      saveInFlightRef.current = false;
      pendingSaveRef.current = null;
    };
  }, []);

  useEffect(() => {
    saveTokenRef.current += 1;
    saveInFlightRef.current = false;
    pendingSaveRef.current = null;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!albumSlug) {
      setAlbum(null);
      applyReviewState(null);
      return;
    }
    let cancelled = false;
    setAlbum(null);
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
        if (!cancelled) {
          setAlbum(loaded);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(
            (current) =>
              current ?? (reason instanceof Error ? reason.message : "Could not load album"),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [albumSlug, applyReviewState]);

  const selectedTrack = album?.tracks.find((track) => track.number === routeTrackNumber) ?? null;

  useEffect(() => {
    if (!album) {
      return;
    }
    const firstTrack = album.tracks[0]?.number;
    if (firstTrack === undefined) {
      return;
    }
    const requestedTrack = parseTrackNumber(params.trackNumber);
    const trackNumber = album.tracks.some((track) => track.number === requestedTrack)
      ? (requestedTrack ?? firstTrack)
      : firstTrack;
    const variant = parseVariantSlug(params.variantSlug) ?? "Instrumental";
    if (trackNumber !== requestedTrack || variant !== parseVariantSlug(params.variantSlug)) {
      navigate(reviewPath(albumSlug, trackNumber, variant), { replace: true });
    }
  }, [album, albumSlug, navigate, params.trackNumber, params.variantSlug]);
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
    pendingHydrationRef.current = null;
    setCatalog(null);
    setFilter("");
    setSelectedTime(0);
    setSeekRequest(null);
    setWorkspacesByVariant(createEmptyWorkspaces());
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
    hydratedWorkspacesRef.current = hydrated;
    pendingHydrationRef.current = hydrated;
    setWorkspacesByVariant(hydrated);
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
      pendingHydrationRef.current = null;
      return;
    }
    if (pendingHydrationRef.current !== null) {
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

  const variantWorkspaces = workspacesByVariant[activeVariant] ?? [];
  const workspaceSlugs = useMemo(() => workspaceRouteSlugs(variantWorkspaces), [variantWorkspaces]);
  const slugMatches =
    workspaceSlugParam !== undefined && workspaceSlugs.includes(workspaceSlugParam);
  const rememberedIndex =
    workspaceSlugParam !== undefined && !slugMatches
      ? variantWorkspaces.findIndex(
          (workspace) => workspace.id === lastActiveWorkspaceIdRef.current,
        )
      : -1;
  const activeWorkspaceIndex =
    rememberedIndex >= 0
      ? rememberedIndex
      : resolveWorkspaceIndex(variantWorkspaces, workspaceSlugParam);
  const activeWorkspace = variantWorkspaces[activeWorkspaceIndex];
  const activeWorkspaceId = activeWorkspace?.id ?? "";

  useEffect(() => {
    if (activeWorkspaceId) {
      lastActiveWorkspaceIdRef.current = activeWorkspaceId;
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (!albumSlug || !selectedTrack || !routeVariant || variantWorkspaces.length === 0) {
      return;
    }
    const activeSlug = workspaceSlugs[activeWorkspaceIndex];
    if (activeSlug && workspaceSlugParam !== activeSlug) {
      navigate(workspacePath(albumSlug, selectedTrack.number, activeVariant, activeSlug), {
        replace: true,
      });
    }
  }, [
    activeVariant,
    activeWorkspaceIndex,
    albumSlug,
    navigate,
    routeVariant,
    selectedTrack,
    variantWorkspaces.length,
    workspaceSlugParam,
    workspaceSlugs,
  ]);

  const formulaScope =
    albumSlug && selectedTrack
      ? formulaScopeKey(albumSlug, selectedTrack.number, activeVariant)
      : "";

  useEffect(() => {
    setFormulas(formulaScope ? loadFormulas(formulaScope) : []);
  }, [formulaScope]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset transient subtraction state when the scope or workspace changes
  useEffect(() => {
    subtractionAbortRef.current?.abort();
    subtractionAbortRef.current = null;
    setSubtraction({ add: [], subtract: [] });
    setEditingFormulaId(null);
    setSubtractionBusy(false);
    clearSubtractionError();
    setVirtualRows([]);
    setSelectionRequest(null);
  }, [formulaScope, activeWorkspaceId]);

  useEffect(() => {
    return () => {
      subtractionAbortRef.current?.abort();
    };
  }, []);

  const termLabel = useCallback(
    (termId: string): string => {
      const file = filesById.get(termId);
      if (!file) {
        return termId;
      }
      if (file.channel) {
        return `${file.channel.sourceName} · Ch ${file.channel.channel.toString()}`;
      }
      return trackDisplayLabel(file);
    },
    [filesById],
  );

  const termColor = useCallback(
    (termId: string): string => {
      const file = filesById.get(termId);
      return file ? modelInfo(file).color : "var(--color-accent)";
    },
    [filesById],
  );

  const termOptions = useMemo(
    () =>
      [...filesById.values()]
        .map((file) => ({
          id: file.id,
          label: file.channel
            ? `${file.channel.sourceName} · Ch ${file.channel.channel.toString()}`
            : trackDisplayLabel(file),
        }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    [filesById],
  );

  const activeFiles = useMemo(
    () =>
      (activeWorkspace?.rows ?? [])
        .map((row) => filesById.get(row.fileId))
        .filter((file): file is ReviewFile => file !== undefined),
    [activeWorkspace, filesById],
  );

  const virtualFiles = useMemo<ReviewFile[]>(
    () =>
      virtualRows.map((row) => ({
        area: "postprocessed",
        channels: row.channels,
        id: row.fileId,
        name: row.name,
        relative_path: "",
        size_bytes: 0,
        virtual: {
          add: row.add,
          formulaId: row.formulaId,
          name: row.name,
          subtract: row.subtract,
        },
      })),
    [virtualRows],
  );

  const virtualAudioUrls = useMemo(
    () => Object.fromEntries(virtualRows.map((row) => [row.fileId, row.audioUrl])),
    [virtualRows],
  );

  const workspaceFiles = useMemo(
    () => [...activeFiles, ...virtualFiles],
    [activeFiles, virtualFiles],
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the selected note when the view changes
  useEffect(() => {
    setSelectedCommentIds([]);
  }, [albumSlug, activeVariant, selectedTrack?.project]);

  const addComment = (text: string, timeSeconds: number | null, track: string | null) => {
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
      track,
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

  const moveComments = (moves: { commentId: string; timeSeconds: number }[]) => {
    const valid = moves.filter((move) => Number.isFinite(move.timeSeconds));
    if (valid.length === 0) {
      return;
    }
    updateActiveComments((comments) =>
      comments.map((comment) => {
        const move = valid.find((item) => item.commentId === comment.id);
        return move ? { ...comment, time_seconds: Math.max(0, move.timeSeconds) } : comment;
      }),
    );
  };

  const selectComments = (comments: ReviewComment[]) => {
    setSelectedCommentIds(comments.map((comment) => comment.id));
    const target = comments.find((comment) => comment.time_seconds !== null);
    if (!target || target.time_seconds === null) {
      return;
    }
    seekTokenRef.current += 1;
    setSeekRequest({ time: target.time_seconds, token: seekTokenRef.current });
  };

  const workspaceTrackLabels = useMemo(
    () => [
      ...new Set(
        workspaceFiles
          .map((file) => trackDisplayLabel(file).trim())
          .filter((label) => label.length > 0),
      ),
    ],
    [workspaceFiles],
  );

  const addFileToWorkspace = (file: ReviewFile) => {
    setWorkspacesByVariant((current) => {
      const list = current[activeVariant];
      const index = Math.max(
        0,
        list.findIndex((workspace) => workspace.id === activeWorkspaceId),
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
      const index = Math.max(
        0,
        list.findIndex((workspace) => workspace.id === activeWorkspaceId),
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
    if (virtualRows.some((row) => row.fileId === fileId)) {
      setVirtualRows((current) => current.filter((row) => row.fileId !== fileId));
      return;
    }
    setWorkspacesByVariant((current) => {
      const list = current[activeVariant];
      const index = Math.max(
        0,
        list.findIndex((workspace) => workspace.id === activeWorkspaceId),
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
      const index = Math.max(
        0,
        list.findIndex((workspace) => workspace.id === activeWorkspaceId),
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
      id: nextWorkspaceId(list),
      name: `Workspace ${(list.length + 1).toString()}`,
      rows: [],
    };
    const nextList = [...list, created];
    lastActiveWorkspaceIdRef.current = created.id;
    setWorkspacesByVariant((current) => ({
      ...current,
      [activeVariant]: nextList,
    }));
    const newSlug = workspaceRouteSlugs(nextList)[list.length];
    if (newSlug && albumSlug && selectedTrack) {
      navigate(workspacePath(albumSlug, selectedTrack.number, activeVariant, newSlug));
    }
  };

  const removeWorkspace = (workspaceId: string) => {
    const list = workspacesByVariant[activeVariant] ?? [];
    if (list.length <= 1) {
      return;
    }
    const removedIndex = list.findIndex((workspace) => workspace.id === workspaceId);
    if (removedIndex === -1) {
      return;
    }
    const nextList = list.filter((workspace) => workspace.id !== workspaceId);
    const nextIndex =
      removedIndex < activeWorkspaceIndex
        ? activeWorkspaceIndex - 1
        : Math.min(activeWorkspaceIndex, nextList.length - 1);
    const nextActive = nextList[nextIndex];
    if (nextActive) {
      lastActiveWorkspaceIdRef.current = nextActive.id;
    }
    setWorkspacesByVariant((current) => ({
      ...current,
      [activeVariant]: nextList,
    }));
    if (removedIndex <= activeWorkspaceIndex && albumSlug && selectedTrack) {
      const nextSlug = workspaceRouteSlugs(nextList)[nextIndex];
      if (nextSlug) {
        navigate(workspacePath(albumSlug, selectedTrack.number, activeVariant, nextSlug), {
          replace: true,
        });
      }
    }
  };

  const renameWorkspace = (workspaceId: string, name: string) => {
    const nextList = (workspacesByVariant[activeVariant] ?? []).map((workspace) =>
      workspace.id === workspaceId ? { ...workspace, name } : workspace,
    );
    setWorkspacesByVariant((current) => ({
      ...current,
      [activeVariant]: nextList,
    }));
    if (activeWorkspaceId === workspaceId && albumSlug && selectedTrack) {
      const activeIndex = nextList.findIndex((workspace) => workspace.id === workspaceId);
      const renamedSlug = workspaceRouteSlugs(nextList)[activeIndex];
      if (renamedSlug) {
        navigate(workspacePath(albumSlug, selectedTrack.number, activeVariant, renamedSlug), {
          replace: true,
        });
      }
    }
  };

  const persistFormulas = (next: SubtractionFormula[]) => {
    const unique = dedupeFormulas(next);
    setFormulas(unique);
    saveFormulas(formulaScope, unique);
  };

  const addTermsToGroup = (group: "add" | "subtract", ids: string[], moveExisting: boolean) => {
    if (subtractionBusy) {
      return;
    }
    clearSubtractionError();
    setSubtraction((current) => {
      const otherGroup = group === "add" ? "subtract" : "add";
      const target = [...current[group]];
      let other = [...current[otherGroup]];
      for (const id of ids) {
        if (!filesById.has(id)) {
          continue;
        }
        if (moveExisting && other.includes(id)) {
          other = other.filter((item) => item !== id);
          if (!target.includes(id)) {
            target.push(id);
          }
          continue;
        }
        if (!target.includes(id) && !other.includes(id)) {
          target.push(id);
        }
      }
      return group === "add" ? { add: target, subtract: other } : { add: other, subtract: target };
    });
  };

  const moveSubtractionTerm = (from: "add" | "subtract", termId: string) => {
    if (subtractionBusy) {
      return;
    }
    clearSubtractionError();
    setSubtraction((current) => {
      const targetGroup = from === "add" ? "subtract" : "add";
      const source = current[from].filter((item) => item !== termId);
      const target = current[targetGroup].includes(termId)
        ? current[targetGroup]
        : [...current[targetGroup], termId];
      return from === "add" ? { add: source, subtract: target } : { add: target, subtract: source };
    });
  };

  const removeSubtractionTerm = (group: "add" | "subtract", termId: string) => {
    if (subtractionBusy) {
      return;
    }
    clearSubtractionError();
    setSubtraction((current) => ({
      ...current,
      [group]: current[group].filter((item) => item !== termId),
    }));
  };

  const clearSubtraction = () => {
    if (subtractionBusy) {
      return;
    }
    setSubtraction({ add: [], subtract: [] });
    setEditingFormulaId(null);
    clearSubtractionError();
  };

  const computeSubtraction = async (
    addIds: string[],
    subtractIds: string[],
    targetFormula: SubtractionFormula | null,
    clearAfter = false,
  ) => {
    if (subtractionBusy || formulaScope === "" || validateSubtraction(addIds, subtractIds)) {
      return;
    }
    subtractionAbortRef.current?.abort();
    const controller = new AbortController();
    subtractionAbortRef.current = controller;
    setSubtractionBusy(true);
    clearSubtractionError();
    try {
      const result = await createSubtraction(addIds, subtractIds, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      let nextFormulas = formulas;
      let formula: SubtractionFormula;
      if (targetFormula) {
        formula = {
          ...targetFormula,
          add: [...addIds],
          subtract: [...subtractIds],
        };
        nextFormulas = formulas.map((item) => (item.id === formula.id ? formula : item));
      } else {
        formula = { add: [...addIds], id: newFormulaId(), subtract: [...subtractIds] };
        nextFormulas = [...formulas, formula];
      }
      persistFormulas(nextFormulas);
      const name = formula.name ?? automaticFormulaName(addIds, subtractIds, termLabel);
      const virtual: VirtualSubtraction = {
        add: [...addIds],
        audioUrl: result.audio_url,
        channels: result.channels,
        durationSeconds: result.duration_seconds,
        fileId: `virtual-${formula.id}-${result.id}`,
        formulaId: formula.id,
        name,
        resultId: result.id,
        sampleRate: result.sample_rate,
        subtract: [...subtractIds],
      };
      setVirtualRows((current) => [
        ...current.filter((row) => row.formulaId !== formula.id),
        virtual,
      ]);
      if (clearAfter) {
        setSubtraction({ add: [], subtract: [] });
        setEditingFormulaId(null);
      } else {
        setEditingFormulaId(formula.id);
      }
    } catch (error: unknown) {
      if (!controller.signal.aborted) {
        setSubtractionError(
          error instanceof Error ? error.message : "Could not compute subtraction",
        );
        setSubtractionErrorTermId(error instanceof SubtractionRequestError ? error.termId : null);
      }
    } finally {
      if (subtractionAbortRef.current === controller) {
        subtractionAbortRef.current = null;
        setSubtractionBusy(false);
      }
    }
  };

  const createSubtractionResult = () => {
    if (subtractionBusy) {
      return;
    }
    const target = editingFormulaId
      ? (formulas.find((formula) => formula.id === editingFormulaId) ?? null)
      : null;
    if (target) {
      const duplicate = formulas.find(
        (formula) =>
          formula.id !== target.id &&
          formulasHaveSameExpression(formula, subtraction.add, subtraction.subtract),
      );
      if (duplicate) {
        setSubtractionError("A saved formula with this expression already exists.");
        setSubtractionErrorTermId(null);
        return;
      }
      void computeSubtraction(subtraction.add, subtraction.subtract, target);
      return;
    }
    const existing = formulas.find((formula) =>
      formulasHaveSameExpression(formula, subtraction.add, subtraction.subtract),
    );
    void computeSubtraction(subtraction.add, subtraction.subtract, existing ?? null, true);
  };

  const openFormula = (formulaId: string) => {
    if (subtractionBusy) {
      return;
    }
    const formula = formulas.find((item) => item.id === formulaId);
    if (!formula) {
      return;
    }
    setPanels((current) => ({ ...current, right: true, subtract: true }));
    setSubtraction({ add: [...formula.add], subtract: [...formula.subtract] });
    setEditingFormulaId(formula.id);
    clearSubtractionError();
    const existingRow = virtualRows.find((row) => row.formulaId === formula.id);
    if (existingRow) {
      selectionTokenRef.current += 1;
      setSelectionRequest({ fileId: existingRow.fileId, token: selectionTokenRef.current });
    } else {
      void computeSubtraction(formula.add, formula.subtract, formula);
    }
  };

  const deleteFormula = (formulaId: string) => {
    if (subtractionBusy) {
      return;
    }
    persistFormulas(formulas.filter((formula) => formula.id !== formulaId));
    setVirtualRows((current) => current.filter((row) => row.formulaId !== formulaId));
    if (editingFormulaId === formulaId) {
      setEditingFormulaId(null);
      setSubtraction({ add: [], subtract: [] });
      clearSubtractionError();
    }
  };

  const renameVirtual = (fileId: string, name: string) => {
    const row = virtualRows.find((item) => item.fileId === fileId);
    if (!row) {
      return;
    }
    const trimmed = name.trim();
    const nextName = trimmed || automaticFormulaName(row.add, row.subtract, termLabel);
    setVirtualRows((current) =>
      current.map((item) => (item.fileId === fileId ? { ...item, name: nextName } : item)),
    );
    persistFormulas(
      formulas.map((formula) => {
        if (formula.id !== row.formulaId) {
          return formula;
        }
        const updated: SubtractionFormula = {
          add: formula.add,
          id: formula.id,
          subtract: formula.subtract,
        };
        if (trimmed) {
          updated.name = trimmed;
        }
        return updated;
      }),
    );
  };

  const editVirtual = (fileId: string) => {
    const row = virtualRows.find((item) => item.fileId === fileId);
    if (!row) {
      return;
    }
    setPanels((current) => ({ ...current, right: true, subtract: true }));
    setSubtraction({ add: [...row.add], subtract: [...row.subtract] });
    setEditingFormulaId(row.formulaId);
    clearSubtractionError();
  };

  const cancelSubtraction = () => {
    subtractionAbortRef.current?.abort();
    subtractionAbortRef.current = null;
    setSubtractionBusy(false);
    clearSubtractionError();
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
            onChange={(event) => navigate(reviewPath(event.target.value, 1, activeVariant))}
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
            onChange={(event) => {
              if (albumSlug) {
                navigate(reviewPath(albumSlug, Number(event.target.value), activeVariant));
              }
            }}
            value={selectedTrack?.number ?? ""}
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
            onClick={() => togglePanel("library")}
            title="Toggle library"
            type="button"
          >
            <Icon icon={PanelLeft} />
          </button>
          <button
            aria-keyshortcuts="Alt+R"
            aria-label="Toggle right panel"
            aria-pressed={showRight}
            className={`${styles.panelToggle} ${showRight ? styles.panelToggleActive : ""}`}
            onClick={() => togglePanel("right")}
            title="Toggle right panel (Alt+R)"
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
              onClick={() => {
                if (albumSlug && selectedTrack) {
                  navigate(reviewPath(albumSlug, selectedTrack.number, variant));
                }
              }}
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
        className={`${styles.appMain} ${showLibrary ? "" : styles.noLibrary} ${showRight ? "" : styles.noRight}`}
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
          activeWorkspaceId={activeWorkspaceId}
          audioUrls={virtualAudioUrls}
          comments={activeComments}
          files={workspaceFiles}
          finalFileId={finalFileId}
          onDropFileId={addFileById}
          onEditVirtual={editVirtual}
          onMixChange={updateActiveMix}
          onMoveComments={moveComments}
          onNewWorkspace={newWorkspace}
          onRemoveFile={removeFileFromWorkspace}
          onRemoveGroup={removeChannelGroup}
          onRemoveWorkspace={removeWorkspace}
          onRenameVirtual={renameVirtual}
          onRenameWorkspace={renameWorkspace}
          onSelectComment={selectComments}
          onSelectionChange={setSelectedRowIds}
          onSelectionTimeChange={setSelectedTime}
          onSelectWorkspace={(id) => {
            const index = variantWorkspaces.findIndex((workspace) => workspace.id === id);
            const slug = workspaceSlugs[index];
            if (slug && albumSlug && selectedTrack) {
              lastActiveWorkspaceIdRef.current = id;
              navigate(workspacePath(albumSlug, selectedTrack.number, activeVariant, slug));
            }
          }}
          onSetFinal={selectFinalVersion}
          savedMix={activeMix}
          seekRequest={seekRequest}
          selectedCommentIds={selectedCommentIds}
          selectFileRequest={selectionRequest}
          variant={activeVariant}
          workspaces={workspacesByVariant[activeVariant] ?? []}
        />
        <RightPanel
          comments={activeComments}
          finalVersion={activeFinalVersion}
          hidden={!showRight}
          key={`${selectedTrack?.project ?? ""}-${activeVariant}`}
          notesOpen={notesOpen}
          onAddComment={addComment}
          onDeleteComment={deleteComment}
          onEditComment={editComment}
          onSelectComment={(comment) => selectComments([comment])}
          onToggleNotes={() => toggleSection("notes")}
          onToggleSubtract={() => toggleSection("subtract")}
          saveStatus={reviewSaveStatus}
          selectedCommentIds={selectedCommentIds}
          selectedTime={selectedTime}
          subtract={{
            add: subtraction.add,
            busy: subtractionBusy,
            colorFor: termColor,
            editingFormulaId,
            error: subtractionError,
            errorTermId: subtractionErrorTermId,
            formulas,
            labelFor: termLabel,
            mixState: activeMix,
            onAddTerms: addTermsToGroup,
            onCancel: cancelSubtraction,
            onClear: clearSubtraction,
            onCompute: createSubtractionResult,
            onDeleteFormula: deleteFormula,
            onMoveTerm: moveSubtractionTerm,
            onOpenFormula: openFormula,
            onRemoveTerm: removeSubtractionTerm,
            selectedIds: selectedRowIds,
            subtract: subtraction.subtract,
            termOptions,
            workspaceFiles: activeFiles,
          }}
          subtractOpen={subtractOpen}
          trackOptions={workspaceTrackLabels}
          variant={activeVariant}
        />
      </main>
    </div>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route element={<ReviewShell />} path="/" />
      <Route element={<ReviewShell />} path="/albums/:albumSlug" />
      <Route element={<ReviewShell />} path="/albums/:albumSlug/tracks/:trackNumber" />
      <Route element={<ReviewShell />} path="/albums/:albumSlug/tracks/:trackNumber/:variantSlug" />
      <Route
        element={<ReviewShell />}
        path="/albums/:albumSlug/tracks/:trackNumber/:variantSlug/:workspaceSlug"
      />
      <Route element={<Navigate replace to="/" />} path="*" />
    </Routes>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </ThemeProvider>
  );
}
