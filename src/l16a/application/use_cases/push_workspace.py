"""Upload the complete audiost input project to remote storage."""

from pathlib import Path

from l16a.application.files import relative_sizes
from l16a.application.ports.remote_storage import RemoteStorage, StatsCallback
from l16a.application.selection import select_tracks
from l16a.domain.workspace import Workspace


class PushWorkspace:
    """Copy every selected audiost project input to the remote and verify its sizes."""

    def __init__(self, storage: RemoteStorage, input_dir: Path, remote_root: str) -> None:
        """Store the storage port, the local input root and the remote root."""
        self._storage = storage
        self._input_dir = input_dir
        self._remote_root = remote_root.rstrip("/")

    def execute(
        self,
        workspace: Workspace,
        track_number: int | None = None,
        on_stats: StatsCallback | None = None,
    ) -> tuple[str, ...]:
        """Push the selected audiost projects and return their names."""
        pushed: list[str] = []
        for track in select_tracks(workspace, track_number):
            audiost_project = workspace.audiost_project_name(track)
            local = self._input_dir / audiost_project
            relative_sizes(local)
            remote = f"{self._remote_root}/input/{audiost_project}"
            self._storage.copy_to_remote(local, remote, on_stats)
            pushed.append(audiost_project)
        return tuple(pushed)
