import { Minus, Plus, X } from "lucide-react";
import type { CSSProperties, DragEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import type { ReviewFile } from "../../api/review";
import {
  automaticFormulaName,
  type SubtractionFormula,
  validateSubtraction,
} from "../../lib/subtractions";
import { Icon } from "../icons/Icon";
import type { TrackMixMap } from "../LayoutPanel/trackMix";
import styles from "./SubtractPanel.module.css";

type Group = "add" | "subtract";

export interface SubtractPanelProps {
  add: string[];
  subtract: string[];
  formulas: SubtractionFormula[];
  editingFormulaId: string | null;
  busy: boolean;
  error: string | null;
  errorTermId?: string | null;
  labelFor: (termId: string) => string;
  colorFor?: (termId: string) => string;
  termOptions: { id: string; label: string }[];
  layoutFiles: ReviewFile[];
  selectedIds: string[];
  mixState: TrackMixMap;
  onAddTerms: (group: Group, ids: string[], moveExisting: boolean) => void;
  onMoveTerm: (from: Group, termId: string) => void;
  onRemoveTerm: (group: Group, termId: string) => void;
  onClear: () => void;
  onCompute: () => void;
  onCancel: () => void;
  onOpenFormula: (formulaId: string) => void;
  onDeleteFormula: (formulaId: string) => void;
}

function groupTitle(group: Group): string {
  return group === "add" ? "Add" : "Subtract";
}

export function SubtractPanel({
  add,
  subtract,
  formulas,
  editingFormulaId,
  busy,
  colorFor,
  error,
  errorTermId = null,
  labelFor,
  termOptions,
  layoutFiles,
  selectedIds,
  mixState,
  onAddTerms,
  onMoveTerm,
  onRemoveTerm,
  onClear,
  onCompute,
  onCancel,
  onOpenFormula,
  onDeleteFormula,
}: SubtractPanelProps) {
  const [pickedTerm, setPickedTerm] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [overGroup, setOverGroup] = useState<Group | null>(null);
  const [deleteArmedId, setDeleteArmedId] = useState<string | null>(null);
  const validation = validateSubtraction(add, subtract);

  useEffect(() => {
    if (busy) {
      setDeleteArmedId(null);
    }
  }, [busy]);

  useEffect(() => {
    const handleDragStart = () => {
      setDragActive(true);
    };
    const handleDragEnd = () => {
      setDragActive(false);
      setOverGroup(null);
    };
    window.addEventListener("dragstart", handleDragStart);
    window.addEventListener("dragend", handleDragEnd);
    window.addEventListener("drop", handleDragEnd);
    return () => {
      window.removeEventListener("dragstart", handleDragStart);
      window.removeEventListener("dragend", handleDragEnd);
      window.removeEventListener("drop", handleDragEnd);
    };
  }, []);
  const realFiles = useMemo(() => layoutFiles.filter((file) => !file.virtual), [layoutFiles]);
  const anySolo = realFiles.some((file) => mixState[file.id]?.solo === true);
  const audibleIds = realFiles
    .filter((file) => {
      const state = mixState[file.id];
      if (!state) {
        return true;
      }
      return !state.mute && (!anySolo || state.solo);
    })
    .map((file) => file.id);
  const mutedIds = realFiles
    .filter((file) => {
      const state = mixState[file.id];
      if (!state) {
        return false;
      }
      return state.mute || (anySolo && !state.solo);
    })
    .map((file) => file.id);
  const selectedTermIds = realFiles
    .filter((file) => selectedIds.includes(file.id))
    .map((file) => file.id);

  const dropTerm = (event: DragEvent<HTMLElement>, group: Group) => {
    event.preventDefault();
    setOverGroup(null);
    const termId = event.dataTransfer.getData("text/plain");
    if (termId && !busy) {
      onAddTerms(group, [termId], true);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLElement>, group: Group) => {
    event.preventDefault();
    const effect = event.dataTransfer.effectAllowed.toLowerCase();
    event.dataTransfer.dropEffect = effect.includes("move") ? "move" : "copy";
    if (!busy) {
      setOverGroup(group);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>, group: Group) => {
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
      return;
    }
    setOverGroup((current) => (current === group ? null : current));
  };

  const addPicked = (group: Group) => {
    if (pickedTerm) {
      onAddTerms(group, [pickedTerm], false);
      setPickedTerm("");
    }
  };

  const renderGroup = (group: Group) => {
    const terms = group === "add" ? add : subtract;
    const dropState = busy
      ? "disabled"
      : overGroup === group
        ? "over"
        : dragActive
          ? "waiting"
          : "idle";
    const bulkActions: { ids: string[]; label: string }[] = [
      { ids: audibleIds, label: "+ audible" },
      { ids: mutedIds, label: "+ muted" },
      { ids: selectedTermIds, label: "+ selected" },
    ];
    return (
      <section className={styles.group}>
        <div className={styles.groupHeader}>
          <strong>
            <Icon icon={group === "add" ? Plus : Minus} size="sm" /> {groupTitle(group)}
          </strong>
          <div className={styles.bulkActions}>
            {bulkActions.map((action) => (
              <button
                className={styles.smallButton}
                disabled={busy || action.ids.length === 0}
                key={action.label}
                onClick={() => onAddTerms(group, action.ids, false)}
                type="button"
              >
                {action.label}
              </button>
            ))}
          </div>
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: drag and drop zone for audio terms */}
        <div
          className={`${styles.zone} ${
            dropState === "waiting" || dropState === "over" ? styles.zoneWaiting : ""
          } ${dropState === "over" ? styles.zoneOver : ""}`}
          data-drop-state={dropState}
          data-testid={`subtract-zone-${group}`}
          onDragLeave={(event) => handleDragLeave(event, group)}
          onDragOver={(event) => handleDragOver(event, group)}
          onDrop={(event) => dropTerm(event, group)}
        >
          {terms.length === 0 ? (
            <span className={styles.empty}>Drop from the library or a track</span>
          ) : (
            terms.map((termId) => (
              // biome-ignore lint/a11y/noStaticElementInteractions: terms are draggable between groups
              <div
                className={`${styles.term} ${
                  (group === "add" ? subtract : add).includes(termId) ? styles.duplicate : ""
                } ${errorTermId === termId ? styles.termError : ""}`}
                draggable={!busy}
                key={termId}
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", termId);
                  event.dataTransfer.effectAllowed = "move";
                }}
                style={
                  colorFor ? ({ "--track-color": colorFor(termId) } as CSSProperties) : undefined
                }
              >
                <span title={labelFor(termId)}>{labelFor(termId)}</span>
                <button
                  aria-label={`Move ${labelFor(termId)} to ${group === "add" ? "Subtract" : "Add"}`}
                  className={`${styles.termButton} ${styles.termAction}`}
                  disabled={busy}
                  onClick={() => onMoveTerm(group, termId)}
                  title="Move to the other group"
                  type="button"
                >
                  {group === "add" ? "↓" : "↑"}
                </button>
                <button
                  aria-label={`Remove ${labelFor(termId)} from ${groupTitle(group)}`}
                  className={`${styles.termButton} ${styles.termAction}`}
                  disabled={busy}
                  onClick={() => onRemoveTerm(group, termId)}
                  title="Remove term"
                  type="button"
                >
                  <Icon icon={X} size="xs" />
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    );
  };

  return (
    <div className={styles.root}>
      <div className={styles.scroll}>
        <div className={styles.groups}>
          {renderGroup("add")}
          {renderGroup("subtract")}
        </div>
        <div className={styles.picker}>
          <select
            aria-label="Choose a term"
            className={styles.select}
            disabled={busy}
            onChange={(event) => setPickedTerm(event.target.value)}
            value={pickedTerm}
          >
            <option value="">Choose a term</option>
            {termOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <div className={styles.pickerActions}>
            <button
              className={styles.smallButton}
              disabled={busy || !pickedTerm}
              onClick={() => addPicked("add")}
              type="button"
            >
              Add term
            </button>
            <button
              className={styles.smallButton}
              disabled={busy || !pickedTerm}
              onClick={() => addPicked("subtract")}
              type="button"
            >
              Subtract term
            </button>
          </div>
        </div>
        <div className={styles.status} role={error ? "alert" : "status"}>
          {busy ? "Computing..." : (error ?? validation ?? "")}
        </div>
        <div className={styles.formulas}>
          <h3 className={styles.formulasTitle}>Saved formulas · {formulas.length.toString()}</h3>
          {formulas.length === 0 ? (
            <span className={styles.empty}>Results you create are saved here</span>
          ) : (
            formulas.map((formula) => {
              const name =
                formula.name ?? automaticFormulaName(formula.add, formula.subtract, labelFor);
              const deleteArmed = deleteArmedId === formula.id;
              return (
                <div className={styles.formula} key={formula.id}>
                  <span title={name}>{name}</span>
                  <button
                    className={styles.smallButton}
                    disabled={busy}
                    onClick={() => onOpenFormula(formula.id)}
                    type="button"
                  >
                    Open
                  </button>
                  <button
                    aria-label={`Delete formula ${name}`}
                    className={`${styles.termButton} ${styles.termAction} ${deleteArmed ? styles.termActionArmed : ""}`}
                    disabled={busy}
                    onClick={() => {
                      if (!deleteArmed) {
                        setDeleteArmedId(formula.id);
                        return;
                      }
                      setDeleteArmedId(null);
                      onDeleteFormula(formula.id);
                    }}
                    title={deleteArmed ? "Click again to delete" : "Delete formula"}
                    type="button"
                  >
                    {deleteArmed ? "Delete?" : <Icon icon={X} size="xs" />}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
      <div className={styles.actions}>
        <button
          className={styles.createButton}
          disabled={busy || validation !== null}
          onClick={onCompute}
          type="button"
        >
          {editingFormulaId ? "Update result" : "Create result"}
        </button>
        {busy ? (
          <button className={styles.smallButton} onClick={onCancel} type="button">
            Cancel
          </button>
        ) : (
          <button className={styles.smallButton} disabled={busy} onClick={onClear} type="button">
            {editingFormulaId ? "Cancel edit" : "Clear"}
          </button>
        )}
      </div>
    </div>
  );
}
