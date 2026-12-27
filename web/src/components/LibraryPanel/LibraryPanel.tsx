import { ChevronDown } from "lucide-react";
import type { CSSProperties, DragEvent, ReactNode } from "react";
import { useMemo, useState } from "react";
import type { ReviewFile } from "../../api/review";
import {
  buildInputGroups,
  buildOutputAreas,
  LIBRARY_STAGES,
  type LibraryArea,
  type LibraryGroup,
  type LibraryItem,
  type LibraryRow,
  type LibraryStageFilter,
  stageFilterMatches,
} from "../../lib/catalog";
import { Icon } from "../icons/Icon";
import styles from "./LibraryPanel.module.css";

interface LibraryPanelProps {
  inputs: ReviewFile[];
  outputs: ReviewFile[];
  filter: string;
  onFilterChange: (value: string) => void;
  onAddFile: (file: ReviewFile) => void;
  workspaceIds: ReadonlySet<string>;
}

const DEFAULT_OPEN_KEYS = ["Inputs", "Outputs", "Outputs/Postprocessed"];

function dragFile(event: DragEvent<HTMLElement>, file: ReviewFile): void {
  event.dataTransfer.setData("text/plain", file.id);
  event.dataTransfer.effectAllowed = "copy";
}

function SummaryContent({
  children,
  count,
  countClassName = styles.count,
}: {
  children: ReactNode;
  count: number;
  countClassName?: string | undefined;
}) {
  return (
    <>
      <Icon className={styles.summaryIcon} icon={ChevronDown} size="sm" />
      <span className={styles.summaryTitle}>{children}</span>
      <span className={countClassName}>{count}</span>
    </>
  );
}

function defaultOpenKeysFor(outputs: ReviewFile[]): Set<string> {
  const keys = new Set(DEFAULT_OPEN_KEYS);
  const postprocessed = buildOutputAreas(outputs).find((area) => area.title === "Postprocessed");
  const firstGroup = postprocessed?.groups[0];
  if (firstGroup) {
    keys.add(firstGroup.key);
  }
  return keys;
}

interface RowHandlers {
  onShow: (item: LibraryItem) => void;
  onAddFile: (file: ReviewFile) => void;
  workspaceIds: ReadonlySet<string>;
}

function AddButton({ item, onAddFile, onShow, workspaceIds }: RowHandlers & { item: LibraryItem }) {
  const added = workspaceIds.has(item.file.id);
  return (
    <button
      aria-label={`Add ${item.file.name} to workspace`}
      className={styles.addButton}
      disabled={added}
      draggable={!added}
      onClick={() => onAddFile(item.file)}
      onDragStart={(event) => dragFile(event, item.file)}
      onFocus={() => onShow(item)}
      onMouseEnter={() => onShow(item)}
      title={item.full}
      type="button"
    >
      +
    </button>
  );
}

function ModelButton({
  item,
  label,
  onAddFile,
  onShow,
}: {
  item: LibraryItem;
  label: string;
  onAddFile: (file: ReviewFile) => void;
  onShow: (item: LibraryItem) => void;
}) {
  return (
    <button
      aria-label={item.full}
      className={styles.modelButton}
      draggable
      onClick={() => onAddFile(item.file)}
      onDragStart={(event) => dragFile(event, item.file)}
      onFocus={() => onShow(item)}
      onMouseEnter={() => onShow(item)}
      style={{ "--model-color": item.color } as CSSProperties}
      title={item.full}
      type="button"
    >
      {label}
    </button>
  );
}

function OutputRow({
  row,
  models,
  onAddFile,
  onShow,
  workspaceIds,
}: RowHandlers & {
  row: LibraryRow;
  models: string[];
}) {
  const firstItem = row.items[0];
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hovering the row reveals its detail in the footer
    <div
      className={styles.row}
      onMouseEnter={() => {
        if (firstItem) {
          onShow(firstItem);
        }
      }}
    >
      <span className={styles.rowLabel}>
        <span>{row.label}</span>
        {row.sub ? <small>{row.sub}</small> : null}
      </span>
      <span className={styles.cells}>
        {models.length > 0
          ? models.map((model) => {
              const items = row.items.filter((item) => item.model === model);
              if (items.length === 0) {
                return <span aria-hidden="true" className={styles.gap} key={model} />;
              }
              return items.map((item, index) => (
                <ModelButton
                  item={item}
                  key={item.id}
                  label={
                    items.length > 1
                      ? `${item.tag ?? "+"} ${(index + 1).toString()}`
                      : (item.tag ?? "+")
                  }
                  onAddFile={onAddFile}
                  onShow={onShow}
                />
              ));
            })
          : row.items.map((item) => (
              <AddButton
                item={item}
                key={item.id}
                onAddFile={onAddFile}
                onShow={onShow}
                workspaceIds={workspaceIds}
              />
            ))}
      </span>
    </div>
  );
}

function InputRow({ row, onAddFile, onShow, workspaceIds }: RowHandlers & { row: LibraryRow }) {
  const item = row.items[0];
  if (!item) {
    return null;
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hovering the row reveals its detail in the footer
    <div className={styles.row} onMouseEnter={() => onShow(item)}>
      <span className={styles.rowLabel}>
        <span>{row.label}</span>
        {row.sub ? <small>{row.sub}</small> : null}
      </span>
      <span className={styles.cells}>
        {item.playable ? (
          <AddButton
            item={item}
            onAddFile={onAddFile}
            onShow={onShow}
            workspaceIds={workspaceIds}
          />
        ) : (
          <small className={styles.unavailable}>n/a</small>
        )}
      </span>
    </div>
  );
}

function GroupDetails({
  group,
  open,
  onToggle,
  renderRow,
}: {
  group: LibraryGroup;
  open: boolean;
  onToggle: (key: string, open: boolean, target: HTMLDetailsElement) => void;
  renderRow: (row: LibraryRow) => ReactNode;
}) {
  return (
    <details
      className={styles.group}
      onToggle={(event) => onToggle(group.key, event.currentTarget.open, event.currentTarget)}
      open={open}
    >
      <summary className={styles.groupSummary}>
        <SummaryContent count={group.count}>{group.title}</SummaryContent>
      </summary>
      {group.rows.map((row) => renderRow(row))}
    </details>
  );
}

function OutputArea({
  area,
  openKey,
  onToggle,
  renderGroup,
}: {
  area: LibraryArea;
  openKey: (key: string) => boolean;
  onToggle: (key: string, open: boolean, target: HTMLDetailsElement) => void;
  renderGroup: (group: LibraryGroup) => ReactNode;
}) {
  return (
    <details
      className={styles.folder}
      onToggle={(event) => onToggle(area.key, event.currentTarget.open, event.currentTarget)}
      open={openKey(area.key)}
    >
      <summary className={styles.folderSummary}>
        <SummaryContent count={area.count}>{area.title}</SummaryContent>
      </summary>
      <div className={styles.folderBody}>{area.groups.map((group) => renderGroup(group))}</div>
    </details>
  );
}

export function LibraryPanel({
  inputs,
  outputs,
  filter,
  onFilterChange,
  onAddFile,
  workspaceIds,
}: LibraryPanelProps) {
  const [stageFilter, setStageFilter] = useState<LibraryStageFilter>("All");
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => defaultOpenKeysFor(outputs));
  const [detail, setDetail] = useState<LibraryItem | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const filtering = filter.trim().length > 0;

  const visibleInputs = useMemo(
    () => inputs.filter((file) => stageFilterMatches(file, stageFilter)),
    [inputs, stageFilter],
  );
  const visibleOutputs = useMemo(
    () => outputs.filter((file) => stageFilterMatches(file, stageFilter)),
    [outputs, stageFilter],
  );
  const inputGroups = useMemo(() => buildInputGroups(visibleInputs), [visibleInputs]);
  const outputAreas = useMemo(() => buildOutputAreas(visibleOutputs), [visibleOutputs]);

  const isOpen = (key: string): boolean => filtering || openKeys.has(key);

  const handleToggle = (key: string, open: boolean, target: HTMLDetailsElement): void => {
    if (filtering) {
      if (!open) {
        target.open = true;
      }
      return;
    }
    setOpenKeys((current) => {
      const next = new Set(current);
      if (open) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  };

  const showDetail = (item: LibraryItem): void => {
    setDetail(item);
    setCopyState("idle");
  };

  const copyPath = (): void => {
    if (!detail) {
      return;
    }
    const clipboard = navigator.clipboard;
    if (clipboard === undefined) {
      setCopyState("failed");
      return;
    }
    void clipboard.writeText(detail.file.relative_path).then(
      () => setCopyState("copied"),
      () => setCopyState("failed"),
    );
  };

  const renderOutputRow = (row: LibraryRow, models: string[]): ReactNode => (
    <OutputRow
      key={row.id}
      models={models}
      onAddFile={onAddFile}
      onShow={showDetail}
      row={row}
      workspaceIds={workspaceIds}
    />
  );

  const renderGroup = (group: LibraryGroup): ReactNode => (
    <GroupDetails
      group={group}
      key={group.key}
      onToggle={handleToggle}
      open={isOpen(group.key)}
      renderRow={(row) => renderOutputRow(row, group.models)}
    />
  );

  return (
    <aside className={styles.root}>
      <div className={styles.top}>
        <h1 className={styles.title}>Library</h1>
        <input
          aria-label="Filter files"
          className={styles.filter}
          onChange={(event) => onFilterChange(event.target.value)}
          placeholder="Filter: more_vocals rest, pair 3-4, drums"
          value={filter}
        />
        <fieldset aria-label="Filter by stage" className={styles.segments}>
          {LIBRARY_STAGES.map((stage) => (
            <button
              aria-pressed={stageFilter === stage}
              className={`${styles.segment} ${stageFilter === stage ? styles.segmentActive : ""}`}
              key={stage}
              onClick={() => setStageFilter(stage)}
              type="button"
            >
              {stage}
            </button>
          ))}
        </fieldset>
      </div>

      <div className={styles.treeScroll}>
        <details
          className={styles.section}
          onToggle={(event) =>
            handleToggle("Inputs", event.currentTarget.open, event.currentTarget)
          }
          open={isOpen("Inputs")}
        >
          <summary className={styles.sectionSummary}>
            <SummaryContent count={visibleInputs.length} countClassName={styles.sectionCount}>
              INPUTS
            </SummaryContent>
          </summary>
          <div className={styles.sectionBody}>
            {inputGroups.map((group) => (
              <GroupDetails
                group={group}
                key={group.key}
                onToggle={handleToggle}
                open={isOpen(group.key)}
                renderRow={(row) => (
                  <InputRow
                    key={row.id}
                    onAddFile={onAddFile}
                    onShow={showDetail}
                    row={row}
                    workspaceIds={workspaceIds}
                  />
                )}
              />
            ))}
          </div>
        </details>

        <details
          className={styles.section}
          onToggle={(event) =>
            handleToggle("Outputs", event.currentTarget.open, event.currentTarget)
          }
          open={isOpen("Outputs")}
        >
          <summary className={styles.sectionSummary}>
            <SummaryContent count={visibleOutputs.length} countClassName={styles.sectionCount}>
              OUTPUTS
            </SummaryContent>
          </summary>
          <div className={styles.sectionBody}>
            {outputAreas.map((area) => (
              <OutputArea
                area={area}
                key={area.key}
                onToggle={handleToggle}
                openKey={isOpen}
                renderGroup={renderGroup}
              />
            ))}
          </div>
        </details>

        <details className={styles.section}>
          <summary className={styles.sectionSummary}>
            <SummaryContent count={0} countClassName={styles.sectionCount}>
              RESULTS
            </SummaryContent>
          </summary>
          <div className={styles.resultsNote}>
            <small>Your subtractions will appear here as formulas.</small>
          </div>
        </details>
      </div>

      <div className={styles.info}>
        {detail ? (
          <>
            <b style={{ color: detail.color }}>{detail.full}</b>
            {detail.sub ? <div>{detail.sub}</div> : null}
            <code>{detail.file.name}</code>
            <button className={styles.copyButton} onClick={copyPath} type="button">
              {copyState === "copied"
                ? "Copied"
                : copyState === "failed"
                  ? "Copy failed"
                  : "Copy path"}
            </button>
          </>
        ) : (
          "Hover a file to see exactly what it is."
        )}
      </div>
    </aside>
  );
}
