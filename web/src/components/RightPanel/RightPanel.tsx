import { Pencil, X } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ReviewComment, TrackVersion } from "../../api/review";
import { formatNoteTime } from "../../lib/time";
import { Icon } from "../icons/Icon";
import styles from "./RightPanel.module.css";
import { SubtractPanel, type SubtractPanelProps } from "./SubtractPanel";

export type ReviewSaveStatus = "idle" | "saving" | "saved" | "error";

export interface TrackOption {
  id: string;
  label: string;
}

interface RightPanelProps {
  comments: ReviewComment[];
  finalVersion: TrackVersion | null;
  hidden?: boolean;
  notesOpen: boolean;
  subtractOpen: boolean;
  selectedCommentIds?: string[];
  trackLabel?: (mediaFileId: string) => string;
  trackOptions?: TrackOption[];
  onToggleNotes: () => void;
  onToggleSubtract: () => void;
  onAddComment: (text: string, timeSeconds: number | null, mediaFileId: string | null) => void;
  onDeleteComment: (commentId: string) => void;
  onEditComment: (commentId: string, text: string) => void;
  onSelectComment: (comment: ReviewComment) => void;
  saveStatus: ReviewSaveStatus;
  selectedTime: number;
  variant: string;
  subtract: SubtractPanelProps;
}

const SPLIT_STORAGE_KEY = "l16a.review.split";
const MIN_SPLIT = 0.25;
const MAX_SPLIT = 0.75;
const DEFAULT_SPLIT = 0.5;
const KEYBOARD_SPLIT_STEP = 0.05;

function clampSplit(value: number): number {
  return Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, value));
}

function readStoredSplit(): number {
  try {
    const raw = window.localStorage.getItem(SPLIT_STORAGE_KEY);
    if (raw === null) {
      return DEFAULT_SPLIT;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? clampSplit(value) : DEFAULT_SPLIT;
  } catch {
    return DEFAULT_SPLIT;
  }
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function noteLabel(comment: ReviewComment): string {
  return comment.time_seconds !== null ? formatNoteTime(comment.time_seconds) : comment.id;
}

export function RightPanel({
  comments,
  finalVersion,
  hidden = false,
  notesOpen,
  subtractOpen,
  selectedCommentIds = [],
  trackLabel = (mediaFileId: string) => mediaFileId,
  trackOptions = [],
  onToggleNotes,
  onToggleSubtract,
  onAddComment,
  onDeleteComment,
  onEditComment,
  onSelectComment,
  saveStatus,
  selectedTime,
  variant,
  subtract,
}: RightPanelProps) {
  const [draft, setDraft] = useState("");
  const [draftTrack, setDraftTrack] = useState("");
  const [pinned, setPinned] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [deleteArmed, setDeleteArmed] = useState<{ id: string; variant: string } | null>(null);
  const skipBlurRef = useRef(false);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const [splitRatio, setSplitRatio] = useState(readStoredSplit);
  const notesSectionRef = useRef<HTMLElement | null>(null);
  const subtractSectionRef = useRef<HTMLElement | null>(null);
  const splitDragCleanupRef = useRef<(() => void) | null>(null);
  const bothSectionsOpen = notesOpen && subtractOpen;

  useEffect(() => {
    if (editingId) {
      editorRef.current?.focus();
      editorRef.current?.select();
    }
  }, [editingId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SPLIT_STORAGE_KEY, splitRatio.toString());
    } catch {
      // Storage can be unavailable in private or restricted contexts.
    }
  }, [splitRatio]);

  useEffect(() => {
    return () => {
      splitDragCleanupRef.current?.();
    };
  }, []);

  const updateSplitFromPointer = (clientY: number) => {
    const notesSection = notesSectionRef.current;
    const subtractSection = subtractSectionRef.current;
    if (!notesSection || !subtractSection) {
      return;
    }
    const notesRect = notesSection.getBoundingClientRect();
    const subtractRect = subtractSection.getBoundingClientRect();
    const total = notesRect.height + subtractRect.height;
    if (total <= 0) {
      return;
    }
    setSplitRatio(clampSplit((clientY - notesRect.top) / total));
  };

  const startSplitDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !bothSectionsOpen) {
      return;
    }
    event.preventDefault();
    splitDragCleanupRef.current?.();
    const pointerId = event.pointerId;
    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      splitDragCleanupRef.current = null;
    };
    const onPointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) {
        return;
      }
      updateSplitFromPointer(moveEvent.clientY);
    };
    const onPointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) {
        return;
      }
      cleanup();
    };
    splitDragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  };

  const handleSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!bothSectionsOpen) {
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSplitRatio((current) => clampSplit(current - KEYBOARD_SPLIT_STEP));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setSplitRatio((current) => clampSplit(current + KEYBOARD_SPLIT_STEP));
    } else if (event.key === "Home") {
      event.preventDefault();
      setSplitRatio(MIN_SPLIT);
    } else if (event.key === "End") {
      event.preventDefault();
      setSplitRatio(MAX_SPLIT);
    }
  };

  const notesSectionStyle = bothSectionsOpen
    ? ({ "--section-flex": splitRatio.toString() } as CSSProperties)
    : undefined;
  const subtractSectionStyle = bothSectionsOpen
    ? ({ "--section-flex": (1 - splitRatio).toString() } as CSSProperties)
    : undefined;

  const general = comments.filter((comment) => comment.time_seconds === null);
  const ordered = comments
    .filter(
      (comment): comment is ReviewComment & { time_seconds: number } =>
        comment.time_seconds !== null,
    )
    .sort((left, right) => left.time_seconds - right.time_seconds);

  const beginEdit = (comment: ReviewComment) => {
    skipBlurRef.current = false;
    setEditingId(comment.id);
    setEditingText(comment.text);
  };

  const cancelEdit = () => {
    skipBlurRef.current = true;
    setEditingId(null);
    setEditingText("");
  };

  const commitEdit = () => {
    const text = editingText.trim();
    if (editingId && text && text !== comments.find((item) => item.id === editingId)?.text) {
      onEditComment(editingId, text);
    }
    setEditingId(null);
    setEditingText("");
  };

  const submit = () => {
    const text = draft.trim();
    if (!text) {
      return;
    }
    onAddComment(text, pinned ? selectedTime : null, draftTrack || null);
    setDraft("");
  };

  const renderComment = (comment: ReviewComment) => {
    const timeSeconds = comment.time_seconds;
    const timeText = timeSeconds !== null ? formatNoteTime(timeSeconds) : null;
    const label = noteLabel(comment);
    const editing = editingId === comment.id;
    const deleteArmedNote = deleteArmed?.variant === variant && deleteArmed.id === comment.id;
    const track = comment.media_file_id ? trackLabel(comment.media_file_id) : null;
    return (
      <li
        className={`${styles.comment} ${
          selectedCommentIds.includes(comment.id) ? styles.commentActive : ""
        }`}
        key={comment.id}
        onDoubleClick={(event) => {
          if (
            event.target instanceof HTMLElement &&
            event.target.closest("button, input, textarea, select")
          ) {
            return;
          }
          beginEdit(comment);
        }}
      >
        <div className={styles.commentContent}>
          {timeText !== null || track ? (
            <div className={styles.commentMeta}>
              {timeText !== null ? (
                <button
                  className={styles.commentTime}
                  onClick={() => onSelectComment(comment)}
                  onDoubleClick={(event) => event.stopPropagation()}
                  type="button"
                >
                  {timeText}
                </button>
              ) : null}
              {track ? <span className={styles.commentTrack}>{track}</span> : null}
            </div>
          ) : null}
          {editing ? (
            <textarea
              aria-label={`Edit note ${label} text`}
              className={styles.noteTextarea}
              onBlur={() => {
                if (skipBlurRef.current) {
                  skipBlurRef.current = false;
                  return;
                }
                commitEdit();
              }}
              onChange={(event) => setEditingText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  commitEdit();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  cancelEdit();
                }
              }}
              ref={editorRef}
              rows={3}
              value={editingText}
            />
          ) : (
            <p className={styles.commentText}>{comment.text}</p>
          )}
        </div>
        <span className={styles.commentActions}>
          <button
            aria-label={`Edit note ${label}`}
            className={styles.commentAction}
            onClick={() => beginEdit(comment)}
            title="Edit note"
            type="button"
          >
            <Icon icon={Pencil} size="xs" />
          </button>
          <button
            aria-label={`Delete note ${label}`}
            className={`${styles.commentAction} ${deleteArmedNote ? styles.commentActionArmed : ""}`}
            onClick={() => {
              if (!deleteArmedNote) {
                setDeleteArmed({ id: comment.id, variant });
                return;
              }
              setDeleteArmed(null);
              onDeleteComment(comment.id);
            }}
            title={deleteArmedNote ? "Click again to delete" : "Delete note"}
            type="button"
          >
            {deleteArmedNote ? "Delete?" : <Icon icon={X} size="xs" />}
          </button>
        </span>
      </li>
    );
  };

  return (
    <aside className={styles.root} hidden={hidden}>
      <section
        className={`${styles.section} ${notesOpen ? "" : styles.sectionClosed}`}
        data-testid="notes-section"
        ref={notesSectionRef}
        style={notesSectionStyle}
      >
        <button
          aria-expanded={notesOpen}
          className={styles.sectionHeader}
          onClick={onToggleNotes}
          type="button"
        >
          <span>{variant} notes</span>
          <em>{comments.length > 0 ? comments.length.toString() : ""}</em>
        </button>
        <div className={`${styles.sectionBody} ${styles.notesBody}`} hidden={!notesOpen}>
          {saveStatus !== "idle" ? (
            <div className={styles.statusRow}>
              {saveStatus === "saving" ? <span className={styles.status}>Saving...</span> : null}
              {saveStatus === "saved" ? <span className={styles.status}>Saved</span> : null}
              {saveStatus === "error" ? (
                <span className={`${styles.status} ${styles.statusError}`}>
                  Could not save notes
                </span>
              ) : null}
            </div>
          ) : null}
          <div className={styles.notesScroll}>
            {comments.length === 0 ? (
              <p className={`${styles.empty} ${styles.notesEmpty}`}>
                No comments yet for this variant.
              </p>
            ) : (
              <div className={styles.noteSections}>
                {general.length > 0 ? (
                  <section>
                    <h3 className={styles.noteSectionTitle}>General</h3>
                    <ul className={styles.commentList}>{general.map(renderComment)}</ul>
                  </section>
                ) : null}
                {ordered.length > 0 ? (
                  <section>
                    <h3 className={styles.noteSectionTitle}>On the timeline</h3>
                    <ul className={styles.commentList}>{ordered.map(renderComment)}</ul>
                  </section>
                ) : null}
              </div>
            )}
          </div>
          <div className={styles.composer}>
            <textarea
              aria-label="Add note"
              className={styles.noteTextarea}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  submit();
                } else if (event.key === "Escape") {
                  setDraft("");
                }
              }}
              placeholder={
                pinned
                  ? `Note at ${formatNoteTime(selectedTime)}, then Ctrl+Enter`
                  : "General note, then Ctrl+Enter"
              }
              rows={2}
              value={draft}
            />
            <div className={styles.composerRow}>
              <button
                aria-pressed={pinned}
                className={`${styles.timestampToggle} ${
                  pinned ? styles.timestampToggleActive : ""
                }`}
                onClick={() => setPinned((current) => !current)}
                title="Toggle timestamp"
                type="button"
              >
                {pinned ? `At ${formatNoteTime(selectedTime)}` : "No timestamp"}
              </button>
              <select
                aria-label="Note track"
                className={styles.trackSelect}
                onChange={(event) => setDraftTrack(event.target.value)}
                value={draftTrack}
              >
                <option value="">No track</option>
                {trackOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button className={styles.saveButton} onClick={submit} type="button">
                Save
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* biome-ignore lint/a11y/useSemanticElements: horizontal separator widget with pointer drag and keyboard resize */}
      <div
        aria-disabled={!bothSectionsOpen}
        aria-label="Resize notes and subtract"
        aria-orientation="horizontal"
        aria-valuemax={Math.round(MAX_SPLIT * 100)}
        aria-valuemin={Math.round(MIN_SPLIT * 100)}
        aria-valuenow={Math.round(splitRatio * 100)}
        className={`${styles.splitter} ${bothSectionsOpen ? "" : styles.splitterDisabled}`}
        onDoubleClick={(event) => {
          if (!bothSectionsOpen) {
            return;
          }
          event.preventDefault();
          setSplitRatio(DEFAULT_SPLIT);
        }}
        onKeyDown={handleSplitKeyDown}
        onPointerDown={startSplitDrag}
        role="separator"
        tabIndex={bothSectionsOpen ? 0 : -1}
        title="Drag to resize; double-click to reset"
      />

      <section
        className={`${styles.section} ${subtractOpen ? "" : styles.sectionClosed}`}
        data-testid="subtract-section"
        ref={subtractSectionRef}
        style={subtractSectionStyle}
      >
        <button
          aria-expanded={subtractOpen}
          className={styles.sectionHeader}
          onClick={onToggleSubtract}
          type="button"
        >
          <span>Subtract</span>
          <em>
            + {subtract.add.length.toString()} · − {subtract.subtract.length.toString()}
          </em>
        </button>
        <div className={`${styles.sectionBody} ${styles.subtractBody}`} hidden={!subtractOpen}>
          <SubtractPanel {...subtract} />
        </div>
      </section>

      <div className={styles.finalCard}>
        <h2 className={styles.finalTitle}>Final version</h2>
        {finalVersion ? (
          <p className={styles.finalFile} title={finalVersion.audio}>
            {baseName(finalVersion.audio)}
          </p>
        ) : (
          <p className={styles.empty}>None yet. Mark a postprocessed track as final.</p>
        )}
      </div>
    </aside>
  );
}
