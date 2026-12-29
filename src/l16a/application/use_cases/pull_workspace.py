"""Download separated outputs from remote storage."""

from dataclasses import dataclass
from pathlib import Path

from l16a.application.files import filter_included
from l16a.application.ports.remote_storage import RemoteStorage, StatsCallback
from l16a.application.selection import select_tracks
from l16a.domain.workspace import Workspace


@dataclass(frozen=True, slots=True)
class PullResult:
    """Audiost projects pulled from remote storage and the files expected locally."""

    audiost_projects: tuple[str, ...]
    files: int


class PullWorkspace:
    """Copy selected audiost output projects from the remote to the local output root."""

    def __init__(self, storage: RemoteStorage, output_dir: Path, remote_root: str) -> None:
        """Store the storage port, the local output root and the remote root."""
        self._storage = storage
        self._output_dir = output_dir
        self._remote_root = remote_root.rstrip("/")

    def execute(
        self,
        workspace: Workspace,
        track_number: int | None = None,
        model: str | None = None,
        on_stats: StatsCallback | None = None,
    ) -> PullResult:
        """Pull the selected audiost projects and return how many files they hold."""
        audiost_projects: list[str] = []
        files = 0
        for track in select_tracks(workspace, track_number):
            audiost_project = workspace.audiost_project_name(track)
            remote = f"{self._remote_root}/output/{audiost_project}"
            remote_files = self._storage.list_files(remote)
            if not remote_files:
                msg = (
                    f"no separated output found for audiost project {audiost_project!r}; "
                    "run l16a separate first"
                )
                raise FileNotFoundError(msg)
            include = (f"{model}/**",) if model else ()
            expected = filter_included(remote_files, include)
            if not expected:
                msg = f"model {model!r} not found for audiost project {audiost_project!r}"
                raise ValueError(msg)
            local = self._output_dir / audiost_project
            self._storage.copy_from_remote(remote, local, include, on_stats)
            files += len(expected)
            audiost_projects.append(audiost_project)
        return PullResult(audiost_projects=tuple(audiost_projects), files=files)
