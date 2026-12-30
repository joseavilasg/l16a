import { useCallback, useEffect, useMemo, useState } from "react";
import { Outlet, useNavigate, useParams, useSearchParams } from "react-router";
import { fetchWorkspace, type ReviewWorkspace } from "../api/review";
import { parseTrackNumber } from "../lib/routes";
import styles from "./pages.module.css";
import { WorkspaceContext, type WorkspacePageState } from "./useWorkspacePage";

export function WorkspaceProvider() {
  const navigate = useNavigate();
  const params = useParams();
  const workspaceSlug = params.workspaceSlug ?? "";
  const [searchParams, setSearchParams] = useSearchParams();
  const [workspace, setWorkspace] = useState<ReviewWorkspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!workspaceSlug) {
      setWorkspace(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchWorkspace(workspaceSlug)
      .then((loaded) => {
        if (!cancelled) {
          setWorkspace(loaded);
          setLoading(false);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setWorkspace(null);
          setError(reason instanceof Error ? reason.message : "Could not load workspace");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceSlug]);

  const requestedTrack = parseTrackNumber(searchParams.get("track") ?? undefined);
  const selectedTrack =
    workspace?.tracks.find((track) => track.number === requestedTrack) ??
    workspace?.tracks[0] ??
    null;

  const selectTrack = useCallback(
    (trackNumber: number) => {
      const next = new URLSearchParams(searchParams);
      next.set("track", trackNumber.toString());
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const updateWorkspace = useCallback((next: ReviewWorkspace) => {
    setWorkspace(next);
  }, []);

  const value = useMemo<WorkspacePageState>(
    () => ({
      error,
      loading,
      selectedTrack,
      selectTrack,
      updateWorkspace,
      workspace,
      workspaceSlug,
    }),
    [error, loading, selectTrack, selectedTrack, updateWorkspace, workspace, workspaceSlug],
  );

  if (loading && !workspace) {
    return <p className={styles.loadingNote}>Loading workspace…</p>;
  }
  if (error || !workspace) {
    return (
      <main className={styles.errorPage}>
        <h1>Could not open workspace</h1>
        <p>{error ?? "Workspace not found"}</p>
        <button onClick={() => navigate("/")} type="button">
          Back to start
        </button>
      </main>
    );
  }

  return (
    <WorkspaceContext.Provider value={value}>
      <Outlet />
    </WorkspaceContext.Provider>
  );
}
