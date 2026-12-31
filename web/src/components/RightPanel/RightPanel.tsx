import { Pencil, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReviewComment, TrackVersion } from "../../api/review";
import { formatNoteTime } from "../../lib/time";
import { Icon } from "../icons/Icon";
import { SplitPanel } from "../Panel/SplitPanel";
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

  useEffect(() => {
    if (editingId) {
      editorRef.current?.focus();
      editorRef.current?.select();
    }
  }, [editingId]);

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
      <SplitPanel
        ariaLabel="Resize notes and subtract"
        first={{
          bodyClassName: styles.notesBody,
          children: (
            <>
              {saveStatus !== "idle" ? (
                <div className={styles.statusRow}>
                  {saveStatus === "saving" ? (
                    <span className={styles.status}>Saving...</span>
                  ) : null}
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
            </>
          ),
          meta: comments.length > 0 ? comments.length.toString() : "",
          onToggle: onToggleNotes,
          open: notesOpen,
          testId: "notes-section",
          title: `${variant} notes`,
        }}
        second={{
          bodyClassName: styles.subtractBody,
          children: <SubtractPanel {...subtract} />,
          meta: `+ ${subtract.add.length.toString()} · − ${subtract.subtract.length.toString()}`,
          onToggle: onToggleSubtract,
          open: subtractOpen,
          testId: "subtract-section",
          title: "Subtract",
        }}
        storageKey={SPLIT_STORAGE_KEY}
      />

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
