import { createContext, useContext } from "react";
import type { ReviewTrack, ReviewWorkspace } from "../api/review";

export interface WorkspacePageState {
  workspaceSlug: string;
  workspace: ReviewWorkspace | null;
  selectedTrack: ReviewTrack | null;
  error: string | null;
  loading: boolean;
  selectTrack: (trackNumber: number) => void;
  updateWorkspace: (workspace: ReviewWorkspace) => void;
}

export const WorkspaceContext = createContext<WorkspacePageState | null>(null);

export function useWorkspacePage(): WorkspacePageState {
  const value = useContext(WorkspaceContext);
  if (!value) {
    throw new Error("useWorkspacePage must be used inside a WorkspaceProvider");
  }
  return value;
}
