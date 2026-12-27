import { Pencil, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReviewComment, TrackVersion } from "../../api/review";
import { Icon } from "../icons/Icon";
import styles from "./NotesPanel.module.css";

export type ReviewSaveStatus = "idle" | "saving" | "saved" | "error";

interface NotesPanelProps {
  comments?: ReviewComment[];
  finalVersion: TrackVersion | null;
  hidden?: boolean;
  onAddComment?: (text: string, timeSeconds: number) => void;
  onDeleteComment?: (commentId: string) => void;
  onEditComment?: (commentId: string, text: string) => void;
  onSelectComment?: (timeSeconds: number) => void;
  saveStatus?: ReviewSaveStatus;
  selectedTime?: number;
  variant: string;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function formatNoteTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes.toString().padStart(2, "0")}:${rest.toFixed(3).padStart(6, "0")}`;
}

export function NotesPanel({
  comments = [],
  finalVersion,
  hidden = false,
  onAddComment,
  onDeleteComment,
  onEditComment,
  onSelectComment,
  saveStatus = "idle",
  selectedTime = 0,
  variant,
}: NotesPanelProps) {
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const skipBlurRef = useRef(false);
  const editorRef = useRef<HTMLInputElement | null>(null);
  const ordered = [...comments].sort((left, right) => left.time_seconds - right.time_seconds);

  useEffect(() => {
    if (editingId) {
      editorRef.current?.focus();
      editorRef.current?.select();
    }
  }, [editingId]);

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
      onEditComment?.(editingId, text);
    }
    setEditingId(null);
    setEditingText("");
  };

  const submit = () => {
    const text = draft.trim();
    if (!text || !onAddComment) {
      return;
    }
    onAddComment(text, selectedTime);
    setDraft("");
  };

  return (
    <aside className={styles.root} hidden={hidden}>
      <div className={styles.header}>
        <h2 className={styles.title}>{variant} notes</h2>
        {saveStatus === "saving" ? <span className={styles.status}>Saving...</span> : null}
        {saveStatus === "saved" ? <span className={styles.status}>Saved</span> : null}
        {saveStatus === "error" ? (
          <span className={`${styles.status} ${styles.statusError}`}>Could not save notes</span>
        ) : null}
      </div>
      {ordered.length === 0 ? (
        <p className={styles.empty}>No comments yet for this variant.</p>
      ) : (
        <ul className={styles.commentList}>
          {ordered.map((comment) => {
            const time = formatNoteTime(comment.time_seconds);
            const editing = editingId === comment.id;
            return (
              <li
                className={styles.comment}
                key={comment.id}
                onDoubleClick={(event) => {
                  if (
                    event.target instanceof HTMLElement &&
                    event.target.closest("button, input")
                  ) {
                    return;
                  }
                  beginEdit(comment);
                }}
              >
                <button
                  className={styles.commentTime}
                  onClick={() => onSelectComment?.(comment.time_seconds)}
                  onDoubleClick={(event) => event.stopPropagation()}
                  type="button"
                >
                  {time}
                </button>
                <span className={styles.commentActions}>
                  <button
                    aria-label={`Edit note ${time}`}
                    className={styles.commentAction}
                    onClick={() => beginEdit(comment)}
                    title="Edit note"
                    type="button"
                  >
                    <Icon icon={Pencil} size="xs" />
                  </button>
                  <button
                    aria-label={`Delete note ${time}`}
                    className={styles.commentAction}
                    onClick={() => onDeleteComment?.(comment.id)}
                    title="Delete note"
                    type="button"
                  >
                    <Icon icon={X} size="xs" />
                  </button>
                </span>
                {editing ? (
                  <input
                    aria-label={`Edit note ${time} text`}
                    className={styles.noteInput}
                    onBlur={() => {
                      if (skipBlurRef.current) {
                        skipBlurRef.current = false;
                        return;
                      }
                      commitEdit();
                    }}
                    onChange={(event) => setEditingText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitEdit();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        cancelEdit();
                      }
                    }}
                    ref={editorRef}
                    value={editingText}
                  />
                ) : (
                  <p className={styles.commentText}>{comment.text}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <input
        aria-label="Add note"
        className={styles.noteInput}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit();
          } else if (event.key === "Escape") {
            setDraft("");
          }
        }}
        placeholder={`Note at ${formatNoteTime(selectedTime)}, then Enter`}
        value={draft}
      />
      <div className={styles.finalCard}>
        <h2 className={styles.finalTitle}>Final version</h2>
      </div>
      {finalVersion ? (
        <p className={styles.finalFile} title={finalVersion.audio}>
          {baseName(finalVersion.audio)}
        </p>
      ) : (
        <p className={styles.empty}>None yet. Mark a postprocessed track as final.</p>
      )}
    </aside>
  );
}
