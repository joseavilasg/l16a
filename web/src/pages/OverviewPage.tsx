import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { fetchCatalog, type ReviewCatalog } from "../api/review";
import { TitleWithExplicit } from "../components/ExplicitBadge/TitleWithExplicit";
import { reviewPath, workspacePhasePath } from "../lib/routes";
import { deriveTrackOverview, type PhaseCell, type TrackOverview } from "../lib/workspace";
import styles from "./pages.module.css";
import { useWorkspacePage } from "./useWorkspacePage";

const COLUMNS: readonly {
  cell: keyof TrackOverview;
  label: string;
  phase: "overview" | "sources" | "profiles" | "review" | "publish";
}[] = [
  { cell: "sources", label: "Sources", phase: "sources" },
  { cell: "prepare", label: "Prepare", phase: "overview" },
  { cell: "separate", label: "Separate", phase: "overview" },
  { cell: "profiles", label: "Profiles", phase: "profiles" },
  { cell: "review", label: "Review", phase: "review" },
  { cell: "publish", label: "Publish", phase: "publish" },
];

interface Job {
  id: number;
  label: string;
  progress: number;
}

let nextJobId = 1;

export function OverviewPage() {
  const navigate = useNavigate();
  const { workspace, selectTrack, workspaceSlug } = useWorkspacePage();
  const [catalogs, setCatalogs] = useState<Record<number, ReviewCatalog | null>>({});
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [jobs, setJobs] = useState<Job[]>([]);

  useEffect(() => {
    if (!workspace) {
      return;
    }
    let cancelled = false;
    setCatalogs({});
    setSelected(new Set());
    for (const track of workspace.tracks) {
      fetchCatalog(track.audiost_project)
        .then((catalog) => {
          if (!cancelled) {
            setCatalogs((current) => ({ ...current, [track.number]: catalog }));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setCatalogs((current) => ({ ...current, [track.number]: null }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [workspace]);

  useEffect(() => {
    if (jobs.every((job) => job.progress >= 100)) {
      return;
    }
    const timer = window.setInterval(() => {
      setJobs((current) =>
        current.map((job) =>
          job.progress < 100 ? { ...job, progress: Math.min(100, job.progress + 5) } : job,
        ),
      );
    }, 400);
    return () => window.clearInterval(timer);
  }, [jobs]);

  if (!workspace) {
    return null;
  }

  const allSelected = workspace.tracks.length > 0 && selected.size === workspace.tracks.length;

  const toggleTrack = (number: number) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(number)) {
        next.delete(number);
      } else {
        next.add(number);
      }
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(workspace.tracks.map((track) => track.number)));
  };

  const startJob = (label: string) => {
    if (selected.size === 0) {
      return;
    }
    setJobs((current) => [
      ...current,
      { id: nextJobId++, label: `${label} · ${selected.size.toString()} track(s)`, progress: 0 },
    ]);
  };

  const openCell = (
    trackNumber: number,
    phase: "overview" | "sources" | "profiles" | "review" | "publish",
  ) => {
    if (phase === "overview") {
      selectTrack(trackNumber);
      return;
    }
    if (phase === "review") {
      navigate(reviewPath(workspaceSlug, trackNumber, "Instrumental"));
      return;
    }
    navigate(workspacePhasePath(workspaceSlug, phase, trackNumber));
  };

  const cellClass = (cell: PhaseCell) =>
    `${styles.statusCell} ${styles[`status_${cell.kind}`] ?? ""}`;

  return (
    <>
      {workspace.tracks.length === 0 ? (
        <>
          <h3 className={styles.emptyWorkspaceTitle}>{workspace.name}</h3>
          <div className={styles.emptyState}>
            <p>
              <b>This workspace has no tracks yet.</b>
            </p>
            <button
              className={styles.primaryButton}
              onClick={() => navigate(workspacePhasePath(workspaceSlug, "sources"))}
              type="button"
            >
              Search a song or album
            </button>
          </div>
        </>
      ) : (
        <>
          <div className={styles.tableScroll}>
            <table className={styles.overviewTable}>
              <thead>
                <tr>
                  <th className={styles.checkCell}>
                    <input
                      aria-label="Select all"
                      checked={allSelected}
                      onChange={toggleAll}
                      type="checkbox"
                    />
                  </th>
                  <th>Track</th>
                  {COLUMNS.map((column) => (
                    <th key={column.label}>{column.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {workspace.tracks.map((track) => {
                  const overview = deriveTrackOverview(track, catalogs[track.number] ?? null);
                  return (
                    <tr key={track.number}>
                      <td className={styles.checkCell}>
                        <input
                          aria-label={`Select ${track.title}`}
                          checked={selected.has(track.number)}
                          onChange={() => toggleTrack(track.number)}
                          type="checkbox"
                        />
                      </td>
                      <td className={styles.trackNameCell}>
                        <div className={styles.trackNameInner}>
                          <span>{String(track.number).padStart(2, "0")}</span>
                          <strong>
                            <TitleWithExplicit explicit={track.explicit}>
                              {track.title}
                            </TitleWithExplicit>
                          </strong>
                        </div>
                      </td>
                      {COLUMNS.map((column) => {
                        const cell = overview[column.cell];
                        return (
                          <td key={column.label}>
                            <button
                              className={cellClass(cell)}
                              onClick={() => openCell(track.number, column.phase)}
                              title={cell.title}
                              type="button"
                            >
                              {cell.label}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className={styles.batchBar}>
            <b>{selected.size} selected</b>
            <button
              disabled={selected.size === 0}
              onClick={() => startJob("Download and prepare")}
              type="button"
            >
              Download and prepare
            </button>
            <button
              className={styles.primaryButton}
              disabled={selected.size === 0}
              onClick={() => startJob("Colab batch")}
              type="button"
            >
              Separate on Colab
            </button>
            <button
              onClick={() => navigate(workspacePhasePath(workspaceSlug, "sources"))}
              type="button"
            >
              + Add tracks
            </button>
          </div>
          {jobs.length > 0 ? (
            <section className={styles.jobsDock}>
              <h2 className={styles.sectionBar}>Jobs</h2>
              {jobs.map((job) => (
                <div className={styles.jobRow} key={job.id}>
                  <span>{job.label}</span>
                  <progress max={100} value={job.progress} />
                  <button
                    onClick={() =>
                      setJobs((current) => current.filter((item) => item.id !== job.id))
                    }
                    type="button"
                  >
                    {job.progress < 100 ? "Cancel" : "Dismiss"}
                  </button>
                </div>
              ))}
            </section>
          ) : null}
        </>
      )}
    </>
  );
}
