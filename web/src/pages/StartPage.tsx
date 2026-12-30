import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { createWorkspace, fetchWorkspaces, type WorkspaceSummary } from "../api/review";
import { workspacePath, workspacePhasePath } from "../lib/routes";
import styles from "./pages.module.css";

export function StartPage() {
  const navigate = useNavigate();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"start" | "new">("start");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchWorkspaces()
      .then((items) => {
        if (!cancelled) {
          setWorkspaces(items);
          setLoading(false);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "Could not load workspaces");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const slugPreview = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const create = () => {
    const trimmed = name.trim();
    if (!trimmed || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    createWorkspace(trimmed)
      .then((created) => navigate(workspacePath(created.slug)))
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "Could not create workspace");
        setBusy(false);
      });
  };

  if (mode === "new") {
    return (
      <main className={styles.startMain}>
        <div className={styles.startBox}>
          <h3 className={styles.newTitle}>New workspace</h3>
          <p className={styles.newRow}>
            <input
              aria-label="Workspace name"
              onChange={(event) => setName(event.target.value)}
              placeholder="Visible name"
              value={name}
            />{" "}
            <button
              className={styles.redButton}
              disabled={!name.trim() || busy}
              onClick={create}
              type="button"
            >
              Create
            </button>{" "}
            <button onClick={() => setMode("start")} type="button">
              Cancel
            </button>
          </p>
          <p className={styles.mutedText}>
            Folder: <code>l16a/in/{slugPreview || "…"}/workspace.yaml</code>
          </p>
          {error ? <p className={styles.errorBanner}>{error}</p> : null}
        </div>
      </main>
    );
  }

  const first = workspaces[0];

  return (
    <main className={styles.startMain}>
      <div className={styles.startBox}>
        <h1 className={styles.startLogo}>l16a</h1>
        <div className={styles.startCols}>
          <section>
            <h2 className={styles.sectionBar}>Start</h2>
            <button className={styles.actRow} onClick={() => setMode("new")} type="button">
              <span>New workspace…</span>
              <small>Album, playlist or any list</small>
            </button>
            <button
              className={styles.actRow}
              onClick={() => {
                if (first) {
                  navigate(workspacePath(first.slug));
                }
              }}
              type="button"
            >
              <span>Open workspace…</span>
              <small>From l16a/in/</small>
            </button>
            <button
              className={styles.actRow}
              onClick={() => {
                if (first) {
                  navigate(workspacePhasePath(first.slug, "sources"));
                } else {
                  setMode("new");
                }
              }}
              type="button"
            >
              <span>Search a song or album…</span>
              <small>Creates a workspace from results</small>
            </button>
          </section>
          <section>
            <h2 className={styles.sectionBar}>Recent</h2>
            {loading ? (
              <p className={styles.mutedText}>Loading workspaces…</p>
            ) : workspaces.length === 0 ? (
              <p className={styles.mutedText}>No workspaces yet.</p>
            ) : (
              workspaces.map((workspace) => (
                <button
                  className={styles.actRow}
                  key={workspace.slug}
                  onClick={() => navigate(workspacePath(workspace.slug))}
                  type="button"
                >
                  <span>{workspace.name}</span>
                  <small>
                    {workspace.track_count} track{workspace.track_count === 1 ? "" : "s"}
                  </small>
                </button>
              ))
            )}
            <p className={styles.mutedText}>
              <small>Settings, tools and credentials are under ⚙ inside a workspace.</small>
            </p>
          </section>
        </div>
        {error ? <p className={styles.errorBanner}>{error}</p> : null}
      </div>
    </main>
  );
}
