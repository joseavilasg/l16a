import { Outlet, useLocation } from "react-router";
import styles from "./pages.module.css";
import { useWorkspacePage } from "./useWorkspacePage";
import { type ActivePhase, WorkspaceHeader } from "./WorkspaceHeader";

function phaseFromPath(pathname: string): Exclude<ActivePhase, "review"> {
  if (pathname.endsWith("/sources")) {
    return "sources";
  }
  if (pathname.endsWith("/profiles")) {
    return "profiles";
  }
  if (pathname.endsWith("/publish")) {
    return "publish";
  }
  return "overview";
}

export function WorkspacePhaseLayout() {
  const { pathname } = useLocation();
  const { selectedTrack, workspace } = useWorkspacePage();
  if (!workspace) {
    return null;
  }
  return (
    <div className={styles.shell}>
      <WorkspaceHeader
        activePhase={phaseFromPath(pathname)}
        selectedTrackNumber={selectedTrack?.number}
        workspace={workspace}
      />
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  );
}
