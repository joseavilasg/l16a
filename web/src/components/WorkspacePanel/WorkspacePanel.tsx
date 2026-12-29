import {
  ChevronDown,
  ChevronRight,
  FastForward,
  Maximize2,
  MessageSquare,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Rewind,
  SkipBack,
  Square,
  SquarePen,
  Star,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { audioUrl, type ReviewComment, type ReviewFile } from "../../api/review";
import { WorkspaceMixer } from "../../audio/mixer";
import { modelInfo, type ReviewVariant, trackDisplayLabel } from "../../lib/catalog";
import { formatNoteTime, snapTimeToSample } from "../../lib/time";
import { Icon } from "../icons/Icon";
import { DEFAULT_TRACK_MIX_STATE, type TrackMixMap } from "./trackMix";
import { useTrackMix } from "./useTrackMix";
import { WaveformCanvas } from "./WaveformCanvas";
import styles from "./WorkspacePanel.module.css";
import {
  MIN_VISIBLE_SAMPLES,
  WAVEFORM_FULL_SCALE,
  type WaveformSource,
  waveformFromBuffer,
} from "./waveform";

interface WorkspaceTab {
  id: string;
  name: string;
}

interface WorkspacePanelProps {
  variant: ReviewVariant;
  workspaces: WorkspaceTab[];
  activeWorkspaceId: string;
  onSelectWorkspace: (id: string) => void;
  onNewWorkspace: () => void;
  onRemoveWorkspace: (id: string) => void;
  onRenameWorkspace: (id: string, name: string) => void;
  onSetFinal?: (fileId: string | null) => void;
  finalFileId?: string | null;
  files: ReviewFile[];
  savedMix?: TrackMixMap;
  onMixChange?: (mix: TrackMixMap) => void;
  onRemoveFile: (fileId: string) => void;
  onRemoveGroup?: (sourceFileId: string) => void;
  onDropFileId: (fileId: string) => void;
  onSelectionTimeChange?: (timeSeconds: number) => void;
  onSelectionChange?: (fileIds: string[]) => void;
  comments?: ReviewComment[];
  selectedCommentIds?: string[];
  onSelectComment?: (comments: ReviewComment[]) => void;
  onMoveComments?: (moves: { commentId: string; timeSeconds: number }[]) => void;
  onEditVirtual?: (fileId: string) => void;
  onRenameVirtual?: (fileId: string, name: string) => void;
  audioUrls?: Record<string, string>;
  seekRequest?: { time: number; token: number } | null;
  selectFileRequest?: { fileId: string; token: number } | null;
}

interface LoopRegion {
  start: number;
  end: number;
}

type PlaybackState = "stopped" | "playing" | "paused";

interface LoopBox {
  left: number;
  width: number;
}

interface CommentGuide {
  id: string;
  percent: number;
}

interface TimestampedComment extends ReviewComment {
  time_seconds: number;
}

interface CommentCluster {
  id: string;
  comments: TimestampedComment[];
  percent: number;
  time: number;
  x: number;
}

interface CommentDrag {
  id: string;
  ids: string[];
  moved: boolean;
  originals: Record<string, number>;
  startX: number;
  delta: number;
  width: number;
}

const EMPTY_MIX: TrackMixMap = {};
const MAX_RULER_LABELS = 6;
const MIN_ROW_HEIGHT = 120;
const MAX_ROW_HEIGHT = 900;
const ROW_KEYBOARD_STEP = 20;
const RULER_STEPS = [
  0.00001, 0.00002, 0.00005, 0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1,
  0.2, 0.5, 1, 2, 5, 10, 15, 30, 60,
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes.toString().padStart(2, "0")}:${rest.toFixed(3).padStart(6, "0")}`;
}

function rulerDecimals(step: number): number {
  if (step >= 1) {
    return 0;
  }
  let decimals = 0;
  let resolution = 1;
  while (resolution > step + 1e-12 && decimals < 6) {
    resolution /= 10;
    decimals += 1;
  }
  return decimals;
}

export function formatRulerTime(seconds: number, step: number): string {
  const safe = Math.max(0, seconds);
  const decimals = rulerDecimals(step);
  let minutes = Math.floor(safe / 60);
  let rest = safe - minutes * 60;
  if (decimals === 0) {
    return `${minutes.toString().padStart(2, "0")}:${Math.floor(rest).toString().padStart(2, "0")}`;
  }
  const factor = 10 ** decimals;
  rest = Math.round(rest * factor) / factor;
  if (rest >= 60) {
    minutes += 1;
    rest -= 60;
  }
  return `${minutes.toString().padStart(2, "0")}:${rest.toFixed(decimals).padStart(decimals + 3, "0")}`;
}

interface RulerTick {
  time: number;
  major: boolean;
  percent: number;
  label?: string | undefined;
}

export function rulerStep(visibleSpan: number): number {
  return RULER_STEPS.find((step) => visibleSpan / step <= MAX_RULER_LABELS) ?? 60;
}

export function rulerTicks(visibleStart: number, visibleSpan: number): RulerTick[] {
  const majorStep = rulerStep(visibleSpan);
  const minorStep = majorStep / 5;
  const firstIndex = Math.ceil(visibleStart / minorStep - 1e-9);
  const lastIndex = Math.floor((visibleStart + visibleSpan) / minorStep + 1e-9);
  const ticks: RulerTick[] = [];
  for (let index = firstIndex; index <= lastIndex; index += 1) {
    const time = index * minorStep;
    const major = ((index % 5) + 5) % 5 === 0;
    const percent = ((time - visibleStart) / visibleSpan) * 100;
    if (percent < -0.01 || percent > 100.01) {
      continue;
    }
    ticks.push({
      label: major ? formatRulerTime(time, majorStep) : undefined,
      major,
      percent,
      time,
    });
  }
  return ticks;
}

function visibleRangeBox(
  start: number,
  end: number,
  visibleStart: number,
  visibleSpan: number,
): LoopBox | null {
  const leftPercent = clamp(((start - visibleStart) / visibleSpan) * 100, 0, 100);
  const rightPercent = clamp(((end - visibleStart) / visibleSpan) * 100, 0, 100);
  if (rightPercent <= leftPercent) {
    return null;
  }
  return { left: leftPercent, width: rightPercent - leftPercent };
}

interface SelectionModifiers {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

interface TrackRowProps {
  file: ReviewFile;
  waveform: WaveformSource | null;
  waveformError: string | null;
  selected: boolean;
  muted: boolean;
  solo: boolean;
  gained: number;
  balanced: number;
  starred: boolean;
  visibleStart: number;
  visibleSpan: number;
  currentTime: number;
  anchorPercent: number | null;
  commentGuides: CommentGuide[];
  displayScale: number;
  loopStyle: CSSProperties | null;
  onSelect: (event?: SelectionModifiers) => void;
  onRemove: () => void;
  onToggleMute: () => void;
  onToggleSolo: () => void;
  onGain: (value: number) => void;
  onBalance: (value: number) => void;
  onToggleStar: () => void;
  onResetHeight: () => void;
  onResize: (height: number) => void;
  onSelectTime: (time: number) => void;
  onRenameVirtual?: ((name: string) => void) | undefined;
  onEditVirtual?: (() => void) | undefined;
  rowHeight: number | null;
}

function TrackRow({
  file,
  waveform,
  waveformError,
  selected,
  muted,
  solo,
  gained,
  balanced,
  starred,
  visibleStart,
  visibleSpan,
  currentTime,
  anchorPercent,
  commentGuides,
  displayScale,
  loopStyle,
  onSelect,
  onRemove,
  onToggleMute,
  onToggleSolo,
  onGain,
  onBalance,
  onToggleStar,
  onResetHeight,
  onResize,
  onSelectTime,
  onRenameVirtual,
  onEditVirtual,
  rowHeight,
}: TrackRowProps) {
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const waveCellRef = useRef<HTMLDivElement | null>(null);
  const info = modelInfo(file);
  const label = trackDisplayLabel(file);
  const isVirtual = file.virtual !== null && file.virtual !== undefined;
  const controlName = isVirtual
    ? (file.virtual?.name ?? file.name)
    : file.channel
      ? `${file.name} Ch ${file.channel.channel.toString()}`
      : file.name;
  const clipLabel = isVirtual
    ? label
    : info.tag
      ? `${info.tag} · ${file.name}`
      : file.channel
        ? `${file.name} · Ch ${file.channel.channel.toString()}`
        : file.name;
  const startRename = () => {
    setRenameValue(file.virtual?.name ?? file.name);
    setRenaming(true);
  };
  const commitRename = () => {
    if (renaming && onRenameVirtual) {
      onRenameVirtual(renameValue);
    }
    setRenaming(false);
  };
  const rowElementOf = (handle: HTMLElement): HTMLElement | null =>
    handle.parentElement instanceof HTMLElement ? handle.parentElement : null;
  const handleResizeStart = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const rowElement = rowElementOf(handle);
    const startHeight = rowElement?.getBoundingClientRect().height || MIN_ROW_HEIGHT;
    const startY = event.clientY;
    const pointerId = event.pointerId;
    handle.setPointerCapture?.(pointerId);
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) {
        return;
      }
      const next = clamp(startHeight + moveEvent.clientY - startY, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT);
      onResize(next);
    };
    const onEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) {
        return;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  };
  const handleResizeKey = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const rowElement = rowElementOf(event.currentTarget);
    const current = rowHeight ?? rowElement?.getBoundingClientRect().height ?? MIN_ROW_HEIGHT;
    const direction = event.key === "ArrowDown" ? 1 : -1;
    onResize(clamp(current + direction * ROW_KEYBOARD_STEP, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT));
  };
  const handleWaveClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    onSelect(event);
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const fraction = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    onSelectTime(visibleStart + fraction * visibleSpan);
  };
  return (
    <div
      className={`${styles.row} ${selected ? styles.selectedRow : ""} ${muted ? styles.dimmed : ""}`}
      data-testid={`track-row-${file.id}`}
      style={
        {
          "--track-color": info.color,
          ...(rowHeight !== null ? { height: `${rowHeight}px`, minHeight: 0 } : {}),
        } as CSSProperties
      }
    >
      <div className={styles.rowPanel}>
        <div className={styles.rowLine}>
          <button
            aria-label={`Remove ${controlName}`}
            className={styles.rowTinyButton}
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
            type="button"
          >
            <Icon icon={X} size="xs" />
          </button>
          {renaming ? (
            <input
              aria-label={`Rename ${controlName}`}
              className={styles.rowRenameInput}
              onBlur={commitRename}
              onChange={(event) => setRenameValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  commitRename();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setRenaming(false);
                }
              }}
              value={renameValue}
            />
          ) : (
            // biome-ignore lint/a11y/noStaticElementInteractions: double-click renames a virtual result
            <span
              className={styles.rowLabel}
              onDoubleClick={isVirtual ? startRename : undefined}
              title={label}
            >
              {label}
            </span>
          )}
          {isVirtual ? (
            <>
              <button
                aria-label={`Rename ${controlName}`}
                className={styles.rowTinyButton}
                onClick={(event) => {
                  event.stopPropagation();
                  startRename();
                }}
                title="Rename virtual result"
                type="button"
              >
                <Icon icon={Pencil} size="xs" />
              </button>
              {onEditVirtual ? (
                <button
                  aria-label={`Edit ${controlName} formula`}
                  className={styles.rowTinyButton}
                  onClick={(event) => {
                    event.stopPropagation();
                    onEditVirtual();
                  }}
                  title="Edit formula"
                  type="button"
                >
                  <Icon icon={SquarePen} size="xs" />
                </button>
              ) : null}
            </>
          ) : (
            <button
              aria-label={
                starred
                  ? `Remove ${controlName} as final version`
                  : `Set ${controlName} as final version`
              }
              className={styles.rowTinyButton}
              onClick={(event) => {
                event.stopPropagation();
                onToggleStar();
              }}
              type="button"
            >
              <Icon fill={starred ? "currentColor" : "none"} icon={Star} size="xs" />
            </button>
          )}
        </div>
        <div className={styles.rowLine}>
          <button
            aria-pressed={muted}
            className={`${styles.rowToggle} ${muted ? styles.rowToggleMute : ""}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleMute();
            }}
            type="button"
          >
            Mute
          </button>
          <button
            aria-pressed={solo}
            className={`${styles.rowToggle} ${solo ? styles.rowToggleSolo : ""}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSolo();
            }}
            type="button"
          >
            Solo
          </button>
        </div>
        <label className={styles.sliderLine}>
          <span className={styles.sliderEdge}>
            <Icon icon={Minus} size="xs" />
          </span>
          <input
            aria-label={`Gain ${controlName}`}
            className={styles.slider}
            max={36}
            min={-36}
            onChange={(event) => onGain(Number(event.target.value))}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={() => onGain(0)}
            title={`Gain: ${gained.toString()} dB (double-click resets)`}
            type="range"
            value={gained}
          />
          <span className={styles.sliderEdge}>
            <Icon icon={Plus} size="xs" />
          </span>
        </label>
        <label className={styles.sliderLine}>
          <span className={styles.sliderEdge}>L</span>
          <input
            aria-label={`Balance ${controlName}`}
            className={styles.slider}
            max={100}
            min={-100}
            onChange={(event) => onBalance(Number(event.target.value))}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={() => onBalance(0)}
            title={`Balance: ${balanced.toString()} (double-click resets)`}
            type="range"
            value={balanced}
          />
          <span className={styles.sliderEdge}>R</span>
        </label>
        <button
          aria-label={`Select ${controlName}`}
          className={styles.rowSelectArea}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(event);
          }}
          type="button"
        />
      </div>
      <div
        aria-label={`Seek and select ${controlName}`}
        aria-valuemax={visibleStart + visibleSpan}
        aria-valuemin={visibleStart}
        aria-valuenow={clamp(currentTime, visibleStart, visibleStart + visibleSpan)}
        className={styles.waveCell}
        data-testid={`wave-cell-${file.id}`}
        onClick={handleWaveClick}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect();
            return;
          }
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            onSelect();
            const direction = event.key === "ArrowRight" ? 1 : -1;
            const step = visibleSpan * (event.shiftKey ? 0.2 : 0.05);
            onSelectTime(clamp(currentTime + direction * step, 0, visibleStart + visibleSpan));
          }
        }}
        ref={waveCellRef}
        role="slider"
        tabIndex={0}
      >
        <div className={styles.waveContent}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: rows can be dragged into the subtraction panel */}
          <div
            className={styles.clip}
            draggable={!isVirtual}
            onDragStart={(event) => {
              if (isVirtual) {
                event.preventDefault();
                return;
              }
              event.dataTransfer.setData("text/plain", file.id);
              event.dataTransfer.effectAllowed = "copy";
              const dragElement = waveCellRef.current;
              if (dragElement && typeof event.dataTransfer.setDragImage === "function") {
                const rect = dragElement.getBoundingClientRect();
                const clientX = Number.isFinite(event.clientX) ? event.clientX : 0;
                const clientY = Number.isFinite(event.clientY) ? event.clientY : 0;
                const offsetX = Math.max(0, Math.min(rect.width, clientX - rect.left));
                const offsetY = Math.max(0, Math.min(rect.height, clientY - rect.top));
                event.dataTransfer.setDragImage(
                  dragElement,
                  Number.isFinite(offsetX) ? offsetX : 0,
                  Number.isFinite(offsetY) ? offsetY : 0,
                );
              }
            }}
            title={file.relative_path}
          >
            {clipLabel}
          </div>
          {waveform ? (
            <WaveformCanvas
              color={info.color}
              displayScale={displayScale}
              visibleSpan={visibleSpan}
              visibleStart={visibleStart}
              waveform={waveform}
            />
          ) : waveformError ? (
            <div className={styles.waveMessage}>{waveformError}</div>
          ) : (
            <div className={styles.waveMessage}>Loading waveform...</div>
          )}
          {loopStyle ? <div className={styles.rowLoop} style={loopStyle} /> : null}
          {commentGuides.map((guide) => (
            <div
              className={styles.commentGuide}
              key={`comment-guide-${guide.id}`}
              style={{ left: `${guide.percent}%` }}
            />
          ))}
          {anchorPercent !== null ? (
            <div className={styles.anchorMarker} style={{ left: `${anchorPercent}%` }} />
          ) : null}
        </div>
      </div>
      <button
        aria-label={`Resize ${controlName} timeline`}
        className={styles.rowResize}
        onDoubleClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onResetHeight();
        }}
        onKeyDown={handleResizeKey}
        onPointerDown={handleResizeStart}
        title="Drag to resize timeline"
        type="button"
      />
    </div>
  );
}

export function WorkspacePanel({
  variant,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onNewWorkspace,
  onRemoveWorkspace,
  onRenameWorkspace,
  onSetFinal,
  savedMix = EMPTY_MIX,
  onMixChange,
  finalFileId = null,
  files,
  onRemoveFile,
  onRemoveGroup,
  onDropFileId,
  onSelectionTimeChange,
  onSelectionChange,
  onEditVirtual,
  onRenameVirtual,
  audioUrls,
  comments = [],
  selectedCommentIds = [],
  onMoveComments,
  onSelectComment,
  seekRequest = null,
  selectFileRequest = null,
}: WorkspacePanelProps) {
  const [waveformsByFile, setWaveformsByFile] = useState<Record<string, WaveformSource | null>>({});
  const [waveformErrorsByFile, setWaveformErrorsByFile] = useState<Record<string, string>>({});
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [playbackState, setPlaybackState] = useState<PlaybackState>("stopped");
  const playing = playbackState === "playing";
  const [anchorTime, setAnchorTime] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [loopActive, setLoopActive] = useState(false);
  const [loopRegion, setLoopRegion] = useState<LoopRegion | null>(null);
  const [visibleStart, setVisibleStart] = useState(0);
  const [visibleSpan, setVisibleSpan] = useState(180);
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [starredId, setStarredId] = useState<string | null>(null);
  const [scrollbarWidth, setScrollbarWidth] = useState(0);
  const [rulerWidth, setRulerWidth] = useState(0);
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const audioUrlsRef = useRef<Record<string, string>>(audioUrls ?? {});
  audioUrlsRef.current = audioUrls ?? {};
  const [mixer] = useState(
    () =>
      new WorkspaceMixer({
        audioUrlFor: (fileId) => audioUrlsRef.current[fileId] ?? audioUrl(fileId),
      }),
  );
  const {
    hydrate,
    setBalance,
    setGain,
    states: mixStates,
    toggleMute,
    toggleSolo,
  } = useTrackMix(files);
  const mixChangeRef = useRef(onMixChange);
  mixChangeRef.current = onMixChange;
  const trackAreaRef = useRef<HTMLDivElement | null>(null);
  const rulerRef = useRef<HTMLElement | null>(null);
  const timelineRef = useRef<HTMLElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const loopDragStartRef = useRef<number | null>(null);
  const commentDragRef = useRef<CommentDrag | null>(null);
  const commentDragCleanupRef = useRef<(() => void) | null>(null);
  const suppressCommentClickRef = useRef<string | null>(null);
  const [draggingComments, setDraggingComments] = useState<Record<string, number> | null>(null);
  const previousWorkspaceRef = useRef(activeWorkspaceId);
  const previousTimeRef = useRef(0);
  const viewRef = useRef({ duration: 0, minSpan: 0, visibleSpan: 180, visibleStart: 0 });
  const pendingViewRef = useRef<{ span: number; start: number } | null>(null);
  const wheelFrameRef = useRef<number | null>(null);
  const transportActionsRef = useRef({
    pauseResume: () => {},
    playStop: () => {},
    selectEnd: () => {},
    selectStart: () => {},
  });

  useEffect(() => {
    return () => {
      commentDragCleanupRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (files.length === 0) {
      setSelectedFileId(null);
      setSelectedFileIds([]);
      setSelectionAnchorId(null);
      return;
    }
    const existing = new Set(files.map((file) => file.id));
    setSelectedFileIds((current) => {
      const kept = current.filter((id) => existing.has(id));
      if (kept.length > 0) {
        return kept.length === current.length ? current : kept;
      }
      const first = files[0]?.id;
      return first ? [first] : [];
    });
    if (!selectedFileId || !existing.has(selectedFileId)) {
      const first = files[0]?.id ?? null;
      setSelectedFileId(first);
      setSelectionAnchorId(first);
    }
  }, [files, selectedFileId]);

  useEffect(() => {
    onSelectionChange?.(selectedFileIds);
  }, [onSelectionChange, selectedFileIds]);

  useEffect(() => {
    if (!selectFileRequest || !files.some((file) => file.id === selectFileRequest.fileId)) {
      return;
    }
    setSelectedFileIds([selectFileRequest.fileId]);
    setSelectedFileId(selectFileRequest.fileId);
    setSelectionAnchorId(selectFileRequest.fileId);
  }, [files, selectFileRequest]);

  const selectRow = (fileId: string, event?: SelectionModifiers) => {
    const ids = files.map((file) => file.id);
    const index = ids.indexOf(fileId);
    if (index < 0) {
      return;
    }
    if (event?.shiftKey) {
      const anchorId = selectionAnchorId ?? selectedFileId ?? fileId;
      const anchorIndex = Math.max(0, ids.indexOf(anchorId));
      const start = Math.min(anchorIndex, index);
      const end = Math.max(anchorIndex, index);
      setSelectedFileIds(ids.slice(start, end + 1));
      setSelectedFileId(fileId);
      return;
    }
    if (event?.ctrlKey || event?.metaKey) {
      if (selectedFileIds.includes(fileId)) {
        const next = selectedFileIds.filter((id) => id !== fileId);
        setSelectedFileIds(next);
        if (selectedFileId === fileId) {
          setSelectedFileId(next[0] ?? null);
        }
        return;
      }
      setSelectedFileIds([...selectedFileIds, fileId]);
      setSelectedFileId(fileId);
      if (!selectionAnchorId) {
        setSelectionAnchorId(fileId);
      }
      return;
    }
    setSelectedFileIds([fileId]);
    setSelectedFileId(fileId);
    setSelectionAnchorId(fileId);
  };

  useEffect(() => {
    setStarredId(finalFileId);
  }, [finalFileId]);

  useEffect(() => {
    hydrate(savedMix);
  }, [hydrate, savedMix]);

  useEffect(() => {
    mixChangeRef.current?.(mixStates);
  }, [mixStates]);

  useEffect(() => {
    if (editingWorkspaceId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [editingWorkspaceId]);

  useEffect(() => {
    if (previousWorkspaceRef.current === activeWorkspaceId) {
      return;
    }
    previousWorkspaceRef.current = activeWorkspaceId;
    mixer.reset();
    setPlaybackState("stopped");
    setAnchorTime(0);
    setCurrentTime(0);
    setSelectedFileIds([]);
    setSelectionAnchorId(null);
  }, [activeWorkspaceId, mixer]);

  useEffect(() => {
    for (const file of files) {
      const state = mixStates[file.id] ?? DEFAULT_TRACK_MIX_STATE;
      mixer.setTrackState(file.id, {
        balance: state.balance,
        gain: state.gain,
        muted: state.mute,
      });
    }
  }, [files, mixer, mixStates]);

  useEffect(() => {
    if (files.length === 0) {
      mixer.reset();
      setPlaybackState("stopped");
      setAnchorTime(0);
      setCurrentTime(0);
      setWaveformsByFile({});
      setWaveformErrorsByFile({});
      return;
    }
    let cancelled = false;
    const ids = files.map((file) => file.id);
    const refreshWaveforms = () => {
      if (cancelled) {
        return;
      }
      const next: Record<string, WaveformSource | null> = {};
      const errors: Record<string, string> = {};
      for (const file of files) {
        const buffer = mixer.getBuffer(file.id);
        next[file.id] = buffer ? waveformFromBuffer(buffer, file.channel?.channel ?? null) : null;
        const error = mixer.getLoadError(file.id);
        if (error) {
          errors[file.id] = error;
        }
      }
      setWaveformsByFile(next);
      setWaveformErrorsByFile(errors);
    };
    const unsubscribe = mixer.subscribe(refreshWaveforms);
    void mixer.syncTracks(ids);
    void mixer.ensureLoaded(ids).then(refreshWaveforms);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [files, mixer]);

  useEffect(() => {
    return () => {
      mixer.reset();
    };
  }, [mixer]);

  const waveformScale = useMemo(() => {
    let maxPeak = 0;
    for (const file of files) {
      const waveform = waveformsByFile[file.id];
      if (waveform) {
        maxPeak = Math.max(maxPeak, waveform.maxAmplitude);
      }
    }
    return maxPeak > 0 ? WAVEFORM_FULL_SCALE / maxPeak : 1;
  }, [files, waveformsByFile]);

  const sampleRate = useMemo(() => {
    let maxRate = 48000;
    for (const file of files) {
      const waveform = waveformsByFile[file.id];
      if (waveform) {
        maxRate = Math.max(maxRate, waveform.sampleRate);
      }
    }
    return maxRate;
  }, [files, waveformsByFile]);
  const minSpan = MIN_VISIBLE_SAMPLES / sampleRate;

  const totalDuration =
    files.reduce((max, file) => {
      const waveform = waveformsByFile[file.id];
      return waveform ? Math.max(max, waveform.duration) : max;
    }, 0) || 180;
  const duration = Math.max(minSpan, totalDuration);
  viewRef.current = { duration, minSpan, visibleSpan, visibleStart };

  useEffect(() => {
    setVisibleStart(0);
    setVisibleSpan(duration);
  }, [duration]);

  useEffect(() => {
    const element = rulerRef.current;
    if (!element) {
      return;
    }
    const update = () => {
      setRulerWidth(element.clientWidth);
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    if (files.length === 0) {
      setScrollbarWidth(0);
      return;
    }
    const element = trackAreaRef.current;
    if (!element) {
      return;
    }
    const update = () => {
      setScrollbarWidth(element.offsetWidth - element.clientWidth);
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [files]);

  const showTime = useCallback(
    (time: number) => {
      if (time < visibleStart || time > visibleStart + visibleSpan) {
        setVisibleStart(clamp(time, 0, Math.max(0, duration - visibleSpan)));
      }
    },
    [duration, visibleSpan, visibleStart],
  );

  const revealTime = (time: number, center: boolean) => {
    if (time >= visibleStart && time <= visibleStart + visibleSpan) {
      return;
    }
    setVisibleStart(
      clamp(center ? time - visibleSpan / 2 : time, 0, Math.max(0, duration - visibleSpan)),
    );
  };

  const moveTo = (time: number, repositionPlayback: boolean, center = false) => {
    const next = clamp(snapTimeToSample(time, sampleRate), 0, duration);
    setAnchorTime(next);
    if (!repositionPlayback) {
      if (playbackState !== "stopped") {
        return;
      }
      revealTime(next, center);
      previousTimeRef.current = next;
      setCurrentTime(next);
      mixer.seek(next);
      return;
    }
    revealTime(next, center);
    previousTimeRef.current = next;
    setCurrentTime(next);
    mixer.seek(next);
  };

  const seekTo = (time: number) => {
    moveTo(time, true);
  };

  const selectTime = (time: number) => {
    moveTo(time, false);
  };

  useEffect(() => {
    onSelectionTimeChange?.(anchorTime);
  }, [anchorTime, onSelectionTimeChange]);

  const appliedSeekTokenRef = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new seek request token triggers the seek
  useEffect(() => {
    if (!seekRequest || appliedSeekTokenRef.current === seekRequest.token) {
      return;
    }
    appliedSeekTokenRef.current = seekRequest.token;
    moveTo(seekRequest.time, true, true);
  }, [seekRequest]);

  const startPlayback = (startAt: number) => {
    showTime(startAt);
    previousTimeRef.current = startAt;
    void mixer
      .play(
        files.map((file) => file.id),
        startAt,
      )
      .then((started) => {
        if (started) {
          setPlaybackState("playing");
        }
      })
      .catch(() => {
        setPlaybackState("stopped");
      });
  };

  const togglePlay = () => {
    if (files.length === 0) {
      return;
    }
    if (playing) {
      const position = mixer.pause();
      setCurrentTime(position);
      setPlaybackState("paused");
      return;
    }
    startPlayback(playbackState === "paused" ? currentTime : anchorTime);
  };

  const togglePause = () => {
    if (files.length === 0 || playbackState === "stopped") {
      return;
    }
    if (playing) {
      const position = mixer.pause();
      setCurrentTime(position);
      setPlaybackState("paused");
      return;
    }
    startPlayback(currentTime);
  };

  const stopPlayback = () => {
    if (files.length === 0) {
      return;
    }
    if (playing) {
      mixer.pause();
    }
    const next = clamp(anchorTime, 0, duration);
    mixer.seek(next);
    showTime(next);
    previousTimeRef.current = next;
    setCurrentTime(next);
    setPlaybackState("stopped");
  };

  useEffect(() => {
    if (!playing) {
      return;
    }
    const timer = window.setInterval(() => {
      const position = mixer.getPosition();
      if (loopActive && loopRegion && position >= loopRegion.end) {
        mixer.seek(loopRegion.start);
        showTime(loopRegion.start);
        previousTimeRef.current = loopRegion.start;
        setCurrentTime(loopRegion.start);
        return;
      }
      if (position >= duration) {
        mixer.pause();
        const next = clamp(anchorTime, 0, duration);
        mixer.seek(next);
        showTime(next);
        previousTimeRef.current = next;
        setCurrentTime(next);
        setPlaybackState("stopped");
        return;
      }
      setCurrentTime(position);
    }, 50);
    return () => window.clearInterval(timer);
  }, [anchorTime, duration, loopActive, loopRegion, mixer, playing, showTime]);

  useEffect(() => {
    const previousTime = previousTimeRef.current;
    previousTimeRef.current = currentTime;
    if (!playing || visibleSpan >= duration) {
      return;
    }
    const viewEnd = visibleStart + visibleSpan;
    if (previousTime <= viewEnd && currentTime >= viewEnd && currentTime > previousTime) {
      setVisibleStart(clamp(currentTime, 0, Math.max(0, duration - visibleSpan)));
    }
  }, [currentTime, duration, playing, visibleSpan, visibleStart]);

  useLayoutEffect(() => {
    transportActionsRef.current = {
      pauseResume: () => {
        if (playbackState !== "stopped") {
          togglePause();
        }
      },
      playStop: () => {
        if (playbackState === "stopped") {
          togglePlay();
        } else {
          stopPlayback();
        }
      },
      selectEnd: () => {
        selectTime(duration);
      },
      selectStart: () => {
        selectTime(0);
      },
    };
  });

  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable);
    const isSpace = (event: KeyboardEvent): boolean => event.code === "Space" || event.key === " ";
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      if (isSpace(event)) {
        event.preventDefault();
        event.stopPropagation();
        transportActionsRef.current.playStop();
        return;
      }
      if (event.key === "Home") {
        event.preventDefault();
        event.stopPropagation();
        transportActionsRef.current.selectStart();
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        event.stopPropagation();
        transportActionsRef.current.selectEnd();
        return;
      }
      if (event.key.toLowerCase() === "p") {
        event.preventDefault();
        transportActionsRef.current.pauseResume();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (isSpace(event) && !isEditableTarget(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", onKeyUp, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keyup", onKeyUp, { capture: true });
    };
  }, []);

  useEffect(() => {
    const element = timelineRef.current;
    if (!element) {
      return;
    }
    const flushView = () => {
      wheelFrameRef.current = null;
      const pending = pendingViewRef.current;
      pendingViewRef.current = null;
      if (!pending) {
        return;
      }
      setVisibleStart(pending.start);
      setVisibleSpan(pending.span);
    };
    const scheduleView = (start: number, span: number) => {
      pendingViewRef.current = { span, start };
      if (wheelFrameRef.current !== null) {
        return;
      }
      if (typeof window.requestAnimationFrame === "function") {
        wheelFrameRef.current = window.requestAnimationFrame(flushView);
      } else {
        flushView();
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.altKey && !event.shiftKey) {
        return;
      }
      event.preventDefault();
      const delta = event.deltaY === 0 ? event.deltaX : event.deltaY;
      const pending = pendingViewRef.current;
      const baseStart = pending?.start ?? viewRef.current.visibleStart;
      const baseSpan = pending?.span ?? viewRef.current.visibleSpan;
      const { duration: totalDuration, minSpan: minVisibleSpan } = viewRef.current;
      if (event.altKey) {
        const rect = rulerRef.current?.getBoundingClientRect() ?? element.getBoundingClientRect();
        const fraction = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
        const factor = delta < 0 ? 0.8 : 1.25;
        const nextSpan = clamp(baseSpan * factor, minVisibleSpan, totalDuration);
        const anchor = clamp(baseStart + fraction * baseSpan, baseStart, baseStart + baseSpan);
        const ratio = (anchor - baseStart) / baseSpan;
        const nextStart = clamp(
          anchor - ratio * nextSpan,
          0,
          Math.max(0, totalDuration - nextSpan),
        );
        scheduleView(nextStart, nextSpan);
        return;
      }
      const step = Math.sign(delta) * baseSpan * 0.1;
      const nextStart = clamp(baseStart + step, 0, Math.max(0, totalDuration - baseSpan));
      scheduleView(nextStart, baseSpan);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", onWheel);
      if (wheelFrameRef.current !== null) {
        if (typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(wheelFrameRef.current);
        }
        wheelFrameRef.current = null;
      }
      pendingViewRef.current = null;
    };
  }, []);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const fileId = event.dataTransfer.getData("text/plain");
    if (fileId) {
      onDropFileId(fileId);
    }
  };

  const ticks = useMemo(() => rulerTicks(visibleStart, visibleSpan), [visibleStart, visibleSpan]);
  const rulerEndTime = Math.min(duration, visibleStart + visibleSpan);
  const rulerEndLabel = useMemo(() => {
    const step = rulerStep(visibleSpan);
    return step < 1 ? formatRulerTime(rulerEndTime, step) : formatTime(rulerEndTime);
  }, [rulerEndTime, visibleSpan]);
  const playheadPercent =
    currentTime >= visibleStart && currentTime <= visibleStart + visibleSpan
      ? ((currentTime - visibleStart) / visibleSpan) * 100
      : null;
  const anchorPercent =
    anchorTime >= visibleStart && anchorTime <= visibleStart + visibleSpan
      ? ((anchorTime - visibleStart) / visibleSpan) * 100
      : null;
  const loopBox = loopRegion
    ? visibleRangeBox(loopRegion.start, loopRegion.end, visibleStart, visibleSpan)
    : null;
  const loopStyle = loopBox
    ? ({ left: `${loopBox.left}%`, width: `${loopBox.width}%` } as CSSProperties)
    : null;
  const rulerLoopBox = loopBox;

  const zoomAt = (factor: number, anchor: number) => {
    const nextSpan = clamp(visibleSpan * factor, minSpan, duration);
    const safeAnchor = clamp(anchor, visibleStart, visibleStart + visibleSpan);
    const ratio = (safeAnchor - visibleStart) / visibleSpan;
    const nextStart = clamp(safeAnchor - ratio * nextSpan, 0, Math.max(0, duration - nextSpan));
    setVisibleSpan(nextSpan);
    setVisibleStart(nextStart);
  };

  const zoomAnchor = () =>
    currentTime >= visibleStart && currentTime <= visibleStart + visibleSpan
      ? currentTime
      : visibleStart + visibleSpan / 2;

  const pointerTime = (clientX: number): number => {
    const rect = rulerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return visibleStart;
    }
    const fraction = clamp((clientX - rect.left) / rect.width, 0, 1);
    return clamp(visibleStart + fraction * visibleSpan, 0, duration);
  };

  const commentVisiblePercent = (timeSeconds: number): number | null => {
    if (timeSeconds < visibleStart || timeSeconds > visibleStart + visibleSpan) {
      return null;
    }
    return ((timeSeconds - visibleStart) / visibleSpan) * 100;
  };

  const timestampedComments = comments.filter(
    (comment): comment is TimestampedComment => comment.time_seconds !== null,
  );
  const commentEffectiveTime = (comment: TimestampedComment): number =>
    draggingComments?.[comment.id] ?? comment.time_seconds;
  const commentGuides: CommentGuide[] = timestampedComments.flatMap((comment) => {
    const percent = commentVisiblePercent(commentEffectiveTime(comment));
    return percent === null ? [] : [{ id: comment.id, percent }];
  });

  const clusterWidth = rulerWidth > 0 ? rulerWidth : 900;
  const commentClusters: CommentCluster[] = [];
  const visibleComments = timestampedComments
    .map((comment) => ({ comment, time: commentEffectiveTime(comment) }))
    .filter((item) => commentVisiblePercent(item.time) !== null)
    .sort((left, right) => left.time - right.time);
  for (const item of visibleComments) {
    const percent = commentVisiblePercent(item.time) ?? 0;
    const x = (percent / 100) * clusterWidth;
    const last = commentClusters[commentClusters.length - 1];
    if (last && x - last.x < 26) {
      last.comments.push(item.comment);
    } else {
      commentClusters.push({
        comments: [item.comment],
        id: item.comment.id,
        percent,
        time: item.time,
        x,
      });
    }
  }
  for (const cluster of commentClusters) {
    if (cluster.comments.length > 1) {
      cluster.id = cluster.comments.map((comment) => comment.id).join("|");
    }
  }

  const startCommentDrag = (
    cluster: CommentCluster,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    commentDragCleanupRef.current?.();
    const pointerId = event.pointerId;
    const rect = rulerRef.current?.getBoundingClientRect();
    const originals: Record<string, number> = {};
    for (const comment of cluster.comments) {
      originals[comment.id] = comment.time_seconds;
    }
    const drag: CommentDrag = {
      delta: 0,
      id: cluster.id,
      ids: cluster.comments.map((comment) => comment.id),
      moved: false,
      originals,
      startX: event.clientX,
      width: rect && rect.width > 0 ? rect.width : 0,
    };
    commentDragRef.current = drag;
    setDraggingComments({ ...originals });
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      commentDragCleanupRef.current = null;
    };
    const movedTimes = (): Record<string, number> => {
      const next: Record<string, number> = {};
      for (const comment of cluster.comments) {
        next[comment.id] = clamp(
          snapTimeToSample((originals[comment.id] ?? 0) + drag.delta, sampleRate),
          0,
          duration,
        );
      }
      return next;
    };
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId || commentDragRef.current !== drag) {
        return;
      }
      if (Math.abs(moveEvent.clientX - drag.startX) > 3) {
        drag.moved = true;
      }
      drag.delta =
        drag.width > 0 ? ((moveEvent.clientX - drag.startX) / drag.width) * visibleSpan : 0;
      setDraggingComments(movedTimes());
    };
    const onPointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId || commentDragRef.current !== drag) {
        return;
      }
      cleanup();
      commentDragRef.current = null;
      setDraggingComments(null);
      if (!drag.moved) {
        return;
      }
      suppressCommentClickRef.current = cluster.id;
      window.setTimeout(() => {
        if (suppressCommentClickRef.current === cluster.id) {
          suppressCommentClickRef.current = null;
        }
      }, 0);
      const next = movedTimes();
      const moves = cluster.comments.flatMap((comment) => {
        const timeSeconds = next[comment.id];
        return timeSeconds !== undefined && timeSeconds !== comment.time_seconds
          ? [{ commentId: comment.id, timeSeconds }]
          : [];
      });
      if (moves.length > 0) {
        onMoveComments?.(moves);
      }
    };
    const onPointerCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId || commentDragRef.current !== drag) {
        return;
      }
      cleanup();
      commentDragRef.current = null;
      setDraggingComments(null);
    };
    commentDragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  };

  const handleCommentClick = (cluster: CommentCluster) => {
    if (suppressCommentClickRef.current === cluster.id) {
      suppressCommentClickRef.current = null;
      return;
    }
    onSelectComment?.(cluster.comments);
  };

  const startLoopDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) {
      return;
    }
    const time = pointerTime(event.clientX);
    loopDragStartRef.current = time;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setLoopRegion({ end: time, start: time });
    setLoopActive(false);
  };

  const moveLoopDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (loopDragStartRef.current === null) {
      return;
    }
    const time = pointerTime(event.clientX);
    setLoopRegion({
      end: Math.max(loopDragStartRef.current, time),
      start: Math.min(loopDragStartRef.current, time),
    });
  };

  const endLoopDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (loopDragStartRef.current === null) {
      return;
    }
    const start = Math.min(loopDragStartRef.current, pointerTime(event.clientX));
    const end = Math.max(loopDragStartRef.current, pointerTime(event.clientX));
    loopDragStartRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    if (end - start > 0.05) {
      setLoopRegion({ end, start });
      setLoopActive(true);
    } else {
      setLoopRegion(null);
    }
  };

  const startRenaming = (workspace: WorkspaceTab) => {
    setEditingWorkspaceId(workspace.id);
    setEditingName(workspace.name);
  };

  const commitRename = () => {
    const trimmed = editingName.trim();
    if (editingWorkspaceId && trimmed) {
      onRenameWorkspace(editingWorkspaceId, trimmed);
    }
    setEditingWorkspaceId(null);
  };

  const renderTrackRow = (file: ReviewFile) => {
    const waveform = waveformsByFile[file.id] ?? null;
    const waveformError = waveformErrorsByFile[file.id] ?? null;
    const state = mixStates[file.id] ?? DEFAULT_TRACK_MIX_STATE;
    return (
      <TrackRow
        anchorPercent={selectedFileId === file.id ? anchorPercent : null}
        balanced={state.balance}
        commentGuides={commentGuides}
        currentTime={currentTime}
        displayScale={waveformScale}
        file={file}
        gained={state.gain}
        key={file.id}
        loopStyle={loopStyle}
        muted={state.mute}
        onBalance={(value) => setBalance(file.id, value)}
        onEditVirtual={file.virtual && onEditVirtual ? () => onEditVirtual(file.id) : undefined}
        onGain={(value) => setGain(file.id, value)}
        onRemove={() => onRemoveFile(file.id)}
        onRenameVirtual={
          file.virtual && onRenameVirtual ? (name) => onRenameVirtual(file.id, name) : undefined
        }
        onResetHeight={() =>
          setRowHeights((current) =>
            Object.fromEntries(Object.entries(current).filter(([id]) => id !== file.id)),
          )
        }
        onResize={(height) =>
          setRowHeights((current) =>
            current[file.id] === height ? current : { ...current, [file.id]: height },
          )
        }
        onSelect={(event) => selectRow(file.id, event)}
        onSelectTime={selectTime}
        onToggleMute={() => toggleMute(file.id)}
        onToggleSolo={() => toggleSolo(file.id)}
        onToggleStar={() => {
          const next = starredId === file.id ? null : file.id;
          if (onSetFinal) {
            onSetFinal(next);
          } else {
            setStarredId(next);
          }
        }}
        rowHeight={rowHeights[file.id] ?? null}
        selected={selectedFileIds.includes(file.id)}
        solo={state.solo}
        starred={starredId === file.id}
        visibleSpan={visibleSpan}
        visibleStart={visibleStart}
        waveform={waveform}
        waveformError={waveformError}
      />
    );
  };

  const renderedGroups = new Set<string>();

  return (
    <section className={styles.root}>
      <div className={styles.workspaceBar}>
        {workspaces.map((workspace) => {
          const active = workspace.id === activeWorkspaceId;
          return (
            <div
              className={`${styles.workspaceTab} ${active ? styles.workspaceTabActive : ""}`}
              key={workspace.id}
            >
              {editingWorkspaceId === workspace.id ? (
                <input
                  aria-label={`Rename ${workspace.name}`}
                  className={styles.workspaceRenameInput}
                  onBlur={commitRename}
                  onChange={(event) => setEditingName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.currentTarget.blur();
                    } else if (event.key === "Escape") {
                      setEditingWorkspaceId(null);
                    }
                  }}
                  ref={renameInputRef}
                  value={editingName}
                />
              ) : (
                <button
                  aria-pressed={active}
                  className={styles.workspaceTabName}
                  onClick={() => onSelectWorkspace(workspace.id)}
                  onDoubleClick={() => startRenaming(workspace)}
                  type="button"
                >
                  {workspace.name}
                </button>
              )}
              <button
                aria-label={`Rename ${workspace.name}`}
                className={styles.workspaceTabButton}
                onClick={() => startRenaming(workspace)}
                type="button"
              >
                <Icon icon={Pencil} size="sm" />
              </button>
              <button
                aria-label={`Remove ${workspace.name}`}
                className={styles.workspaceTabButton}
                onClick={() => onRemoveWorkspace(workspace.id)}
                type="button"
              >
                <Icon icon={X} size="sm" />
              </button>
            </div>
          );
        })}
        <button className={styles.newWorkspaceButton} onClick={onNewWorkspace} type="button">
          <Icon icon={Plus} size="sm" /> New workspace
        </button>
      </div>

      <section
        aria-label="Timeline"
        className={styles.timelineBox}
        ref={timelineRef}
        style={{ "--timeline-scrollbar-width": `${scrollbarWidth.toString()}px` } as CSSProperties}
      >
        <div className={styles.timelineHeader}>
          <div className={styles.transport}>
            <span className={styles.time} data-testid="transport-time">
              {formatTime(currentTime)}
            </span>
            <div className={styles.transportGroup}>
              <button
                aria-label="Go to start"
                className={styles.transportButton}
                onClick={() => seekTo(0)}
                type="button"
              >
                <Icon icon={SkipBack} size="sm" />
              </button>
              <button
                aria-label="Back 5 seconds"
                className={styles.transportButton}
                onClick={() => seekTo(currentTime - 5)}
                title="Back 5 seconds"
                type="button"
              >
                <Icon icon={Rewind} size="sm" />
              </button>
              <button className={styles.playButton} onClick={togglePlay} type="button">
                <Icon icon={playing ? Pause : Play} size="sm" /> {playing ? "Pause" : "Play"}
              </button>
              <button
                aria-label="Stop"
                className={styles.transportButton}
                onClick={stopPlayback}
                title="Stop"
                type="button"
              >
                <Icon icon={Square} size="sm" />
              </button>
              <button
                aria-label="Forward 5 seconds"
                className={styles.transportButton}
                onClick={() => seekTo(currentTime + 5)}
                title="Forward 5 seconds"
                type="button"
              >
                <Icon icon={FastForward} size="sm" />
              </button>
            </div>
            <div className={styles.transportGroup}>
              <button
                aria-label="Loop region"
                aria-pressed={loopActive}
                className={`${styles.transportButton} ${loopActive ? styles.transportButtonActive : ""}`}
                onClick={() => setLoopActive((value) => !value)}
                title="Loop region"
                type="button"
              >
                <Icon icon={Repeat} size="sm" />
              </button>
              <button
                aria-label="Zoom out"
                className={styles.transportButton}
                onClick={() => zoomAt(2, zoomAnchor())}
                title="Zoom out"
                type="button"
              >
                <Icon icon={ZoomOut} size="sm" />
              </button>
              <button
                aria-label="Zoom in"
                className={styles.transportButton}
                onClick={() => zoomAt(0.5, zoomAnchor())}
                title="Zoom in"
                type="button"
              >
                <Icon icon={ZoomIn} size="sm" />
              </button>
              <button
                aria-label="Fit timeline"
                className={styles.transportButton}
                onClick={() => {
                  setVisibleStart(0);
                  setVisibleSpan(duration);
                }}
                title="Fit timeline"
                type="button"
              >
                <Icon icon={Maximize2} size="sm" />
              </button>
            </div>
          </div>
        </div>

        <div className={styles.timelineBody}>
          <div className={styles.rulerRow}>
            <span className={styles.rulerHint}>Drag to loop</span>
            <section
              aria-label="Loop selection ruler"
              className={styles.ruler}
              onDoubleClick={() => {
                setLoopRegion(null);
                setLoopActive(false);
              }}
              onPointerCancel={endLoopDrag}
              onPointerDown={startLoopDrag}
              onPointerMove={moveLoopDrag}
              onPointerUp={endLoopDrag}
              ref={rulerRef}
            >
              {ticks.map((tick) => (
                <span
                  className={`${styles.rulerTick} ${tick.major ? styles.rulerTickMajor : ""}`}
                  key={`tick-${tick.time.toString()}`}
                  style={{ left: `${tick.percent}%` }}
                />
              ))}
              {ticks.map((tick) =>
                tick.label &&
                tick.percent <= 90 &&
                (rulerWidth === 0 ||
                  ((100 - tick.percent) / 100) * rulerWidth > rulerEndLabel.length * 8 + 16) ? (
                  <span
                    className={styles.rulerLabel}
                    key={`label-${tick.time.toString()}`}
                    style={{
                      left: `${tick.percent}%`,
                      transform:
                        tick.percent <= 0
                          ? "none"
                          : tick.percent >= 100
                            ? "translateX(-100%)"
                            : "translateX(-50%)",
                    }}
                  >
                    {tick.label}
                  </span>
                ) : null,
              )}
              <span
                className={`${styles.rulerLabel} ${styles.rulerEndLabel}`}
                data-testid="ruler-end-label"
                style={{ left: "100%", transform: "translateX(-100%)" }}
              >
                {rulerEndLabel}
              </span>
              {rulerLoopBox ? (
                <div
                  className={styles.loopRegion}
                  style={{
                    left: `${rulerLoopBox.left}%`,
                    width: `${rulerLoopBox.width}%`,
                  }}
                />
              ) : null}
              {anchorPercent !== null ? (
                <div className={styles.anchorRulerMarker} style={{ left: `${anchorPercent}%` }} />
              ) : null}
              {commentClusters.map((cluster) => {
                const dragging = cluster.comments.some(
                  (comment) => draggingComments?.[comment.id] !== undefined,
                );
                const active = cluster.comments.some((comment) =>
                  selectedCommentIds.includes(comment.id),
                );
                const count = cluster.comments.length;
                const summaries = cluster.comments.map((comment) => comment.text).join("\n");
                return (
                  <button
                    aria-label={
                      count > 1
                        ? `Notes at ${formatNoteTime(cluster.time)} (${count.toString()})`
                        : `Comment at ${formatNoteTime(cluster.time)}: ${cluster.comments[0]?.text ?? ""}`
                    }
                    className={`${styles.commentMarker} ${active ? styles.commentMarkerActive : ""} ${
                      dragging ? styles.commentMarkerDragging : ""
                    }`}
                    key={cluster.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      handleCommentClick(cluster);
                    }}
                    onPointerDown={(event) => startCommentDrag(cluster, event)}
                    style={{ left: `${cluster.percent}%` }}
                    title={`${formatNoteTime(cluster.time)}\n${summaries}`}
                    type="button"
                  >
                    <Icon icon={MessageSquare} size="xs" />
                    {count > 1 ? <em>{count.toString()}</em> : null}
                  </button>
                );
              })}
            </section>
          </div>

          <div className={styles.trackArea} ref={trackAreaRef}>
            {files.length === 0 ? (
              <section
                aria-label="Add tracks"
                className={styles.createArea}
                onDragOver={(event) => event.preventDefault()}
                onDrop={handleDrop}
              >
                <div className={styles.dropHint}>Drag files here to add tracks</div>
              </section>
            ) : (
              <section
                aria-label="Tracks"
                className={styles.trackList}
                onDragOver={(event) => event.preventDefault()}
                onDrop={handleDrop}
              >
                {files.map((file) => {
                  const group = file.channel;
                  if (!group) {
                    return renderTrackRow(file);
                  }
                  if (renderedGroups.has(group.sourceFileId)) {
                    return null;
                  }
                  renderedGroups.add(group.sourceFileId);
                  const groupFiles = files.filter(
                    (item) => item.channel?.sourceFileId === group.sourceFileId,
                  );
                  const groupKey = `${activeWorkspaceId}:${group.sourceFileId}`;
                  const collapsed = collapsedGroups[groupKey] === true;
                  return (
                    <div className={styles.channelGroup} key={groupKey}>
                      <div className={styles.channelGroupHeader}>
                        <button
                          aria-expanded={!collapsed}
                          aria-label={`Toggle ${group.sourceName} channels`}
                          className={styles.channelGroupToggle}
                          onClick={() =>
                            setCollapsedGroups((current) => ({
                              ...current,
                              [groupKey]: !collapsed,
                            }))
                          }
                          type="button"
                        >
                          <Icon icon={collapsed ? ChevronRight : ChevronDown} size="xs" />
                          <span>{group.sourceName}</span>
                          <small>{groupFiles.length.toString()} channels</small>
                        </button>
                        {onRemoveGroup ? (
                          <button
                            aria-label={`Remove ${group.sourceName} group`}
                            className={styles.channelGroupRemove}
                            onClick={() => onRemoveGroup(group.sourceFileId)}
                            title="Remove group"
                            type="button"
                          >
                            <Icon icon={X} size="xs" />
                          </button>
                        ) : null}
                      </div>
                      {collapsed ? null : groupFiles.map(renderTrackRow)}
                    </div>
                  );
                })}
              </section>
            )}
            {files.length > 0 ? (
              <section
                aria-label="Add tracks"
                className={styles.createArea}
                onDragOver={(event) => event.preventDefault()}
                onDrop={handleDrop}
              >
                <div className={styles.dropHint}>Drag files here to add tracks</div>
              </section>
            ) : null}
          </div>
          {playbackState !== "stopped" && playheadPercent !== null ? (
            <div aria-hidden="true" className={styles.timelineOverlay}>
              <div className={styles.timelineOverlayTrack}>
                <div className={styles.timelinePlayhead} style={{ left: `${playheadPercent}%` }} />
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <span className={styles.variantLabel}>{variant}</span>
    </section>
  );
}
