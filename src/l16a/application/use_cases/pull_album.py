"""Download separated outputs from remote storage."""

from dataclasses import dataclass
from pathlib import Path

from l16a.application.files import filter_included
from l16a.application.ports.remote_storage import RemoteStorage, StatsCallback
from l16a.application.selection import select_tracks
from l16a.domain.album import Album


@dataclass(frozen=True, slots=True)
class PullResult:
    """Projects pulled from remote storage and the files expected locally."""

    projects: tuple[str, ...]
    files: int


class PullAlbum:
    """Copy selected project outputs from the remote to the local output root."""

    def __init__(self, storage: RemoteStorage, output_dir: Path, remote_root: str) -> None:
        """Store the storage port, the local output root and the remote root."""
        self._storage = storage
        self._output_dir = output_dir
        self._remote_root = remote_root.rstrip("/")

    def execute(
        self,
        album: Album,
        track_number: int | None = None,
        model: str | None = None,
        on_stats: StatsCallback | None = None,
    ) -> PullResult:
        """Pull the selected projects and return how many files they hold."""
        projects: list[str] = []
        files = 0
        for track in select_tracks(album, track_number):
            project = album.project_name(track)
            remote = f"{self._remote_root}/output/{project}"
            remote_files = self._storage.list_files(remote)
            if not remote_files:
                msg = f"no separated output found for project {project!r}; run l16a separate first"
                raise FileNotFoundError(msg)
            include = (f"{model}/**",) if model else ()
            expected = filter_included(remote_files, include)
            if not expected:
                msg = f"model {model!r} not found for project {project!r}"
                raise ValueError(msg)
            local = self._output_dir / project
            self._storage.copy_from_remote(remote, local, include, on_stats)
            files += len(expected)
            projects.append(project)
        return PullResult(projects=tuple(projects), files=files)
