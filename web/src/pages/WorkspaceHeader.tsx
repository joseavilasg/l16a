import { useNavigate } from "react-router";
import type { ReviewWorkspace } from "../api/review";
import { ThemeSwitcher } from "../components/ThemeSwitcher/ThemeSwitcher";
import { reviewPath, workspacePath, workspacePhasePath } from "../lib/routes";
import styles from "./pages.module.css";

export type ActivePhase = "overview" | "sources" | "profiles" | "publish" | "review";

interface WorkspaceHeaderProps {
  activePhase: ActivePhase;
  onTrackChange?: ((trackNumber: number) => void) | undefined;
  selectedTrackNumber?: number | undefined;
  workspace: ReviewWorkspace;
}

const PHASES: readonly { label: string; key: ActivePhase }[] = [
  { key: "overview", label: "Overview" },
  { key: "sources", label: "Sources" },
  { key: "profiles", label: "Profiles" },
  { key: "review", label: "Review" },
  { key: "publish", label: "Publish" },
];

export function WorkspaceHeader({
  activePhase,
  onTrackChange,
  selectedTrackNumber,
  workspace,
}: WorkspaceHeaderProps) {
  const navigate = useNavigate();
  const slug = workspace.slug;
  const firstTrack = workspace.tracks[0]?.number ?? 1;

  const changeTrack = (next: number) => {
    if (onTrackChange) {
      onTrackChange(next);
      return;
    }
    if (activePhase === "overview") {
      navigate(`${workspacePath(slug)}?track=${next.toString()}`);
      return;
    }
    if (activePhase === "review") {
      navigate(reviewPath(slug, next, "Instrumental"));
      return;
    }
    navigate(workspacePhasePath(slug, activePhase, next));
  };

  const goToPhase = (phase: ActivePhase) => {
    if (phase === "overview") {
      navigate(workspacePath(slug));
      return;
    }
    if (phase === "review") {
      navigate(reviewPath(slug, selectedTrackNumber ?? firstTrack, "Instrumental"));
      return;
    }
    navigate(workspacePhasePath(slug, phase, selectedTrackNumber));
  };

  return (
    <header className={styles.header}>
      <button
        aria-label="Start screen"
        className={styles.brand}
        onClick={() => navigate("/")}
        type="button"
      >
        l16a
      </button>
      <span className={styles.workspaceName}>{workspace.name}</span>
      {workspace.tracks.length > 0 ? (
        <select
          aria-label="Track"
          className={styles.trackSelect}
          onChange={(event) => changeTrack(Number(event.target.value))}
          value={selectedTrackNumber ?? firstTrack}
        >
          {workspace.tracks.map((track) => (
            <option key={track.number} value={track.number}>
              {String(track.number).padStart(2, "0")} — {track.title}
              {track.explicit ? " [E]" : ""}
            </option>
          ))}
        </select>
      ) : null}
      <nav aria-label="Workspace phases" className={styles.phaseNav}>
        {PHASES.map((phase) => {
          const disabled = phase.key === "profiles" && workspace.tracks.length === 0;
          const active = phase.key === activePhase;
          return (
            <button
              aria-current={active ? "page" : undefined}
              className={`${styles.phaseTab} ${active ? styles.phaseTabActive : ""}`}
              disabled={disabled}
              key={phase.key}
              onClick={() => goToPhase(phase.key)}
              type="button"
            >
              {phase.label}
            </button>
          );
        })}
      </nav>
      <div className={styles.headerTools}>
        <ThemeSwitcher />
      </div>
    </header>
  );
}
