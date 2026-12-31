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
  const fullBleed = pathname.endsWith("/sources");
  if (!workspace) {
    return null;
  }
  return (
    <div className={`${styles.shell} ${fullBleed ? styles.shellFlush : ""}`}>
      <WorkspaceHeader
        activePhase={phaseFromPath(pathname)}
        selectedTrackNumber={selectedTrack?.number}
        workspace={workspace}
      />
      <main className={`${styles.main} ${fullBleed ? styles.mainFlush : ""}`}>
        <Outlet />
      </main>
    </div>
  );
}
