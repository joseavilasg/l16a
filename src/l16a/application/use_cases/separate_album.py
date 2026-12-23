"""Run audiost separation on Colab for projects already pushed to Teldrive."""

from collections.abc import Sequence
from pathlib import Path

from l16a.application.files import relative_sizes, unmatched_remote
from l16a.application.ports.remote_storage import RemoteStorage
from l16a.application.ports.separator import LogCallback, Separator
from l16a.application.selection import select_tracks
from l16a.domain.album import Album


class SeparateAlbum:
    """Verify pushed inputs and run remote separation for the selected tracks."""

    def __init__(
        self,
        storage: RemoteStorage,
        separator: Separator,
        input_dir: Path,
        remote_root: str,
        default_models: Sequence[str],
    ) -> None:
        """Store the storage port, separator port, input root and defaults."""
        self._storage = storage
        self._separator = separator
        self._input_dir = input_dir
        self._remote_root = remote_root.rstrip("/")
        self._default_models = tuple(default_models)

    def execute(
        self,
        album: Album,
        track_number: int | None = None,
        models: Sequence[str] | None = None,
        on_log: LogCallback | None = None,
    ) -> tuple[str, ...]:
        """Verify every selected project was pushed, then separate each one."""
        selected_models = tuple(models) if models is not None else self._default_models
        if not selected_models:
            msg = "no models selected"
            raise ValueError(msg)
        tracks = select_tracks(album, track_number)
        plans: list[tuple[str, Sequence[str]]] = []
        for track in tracks:
            project = album.project_name(track)
            local_files = relative_sizes(self._input_dir / project)
            remote = f"{self._remote_root}/input/{project}"
            remote_files = self._storage.list_files(remote)
            if not remote_files:
                msg = f"project {project!r} is not pushed; run l16a push first"
                raise ValueError(msg)
            missing = unmatched_remote(local_files, remote_files)
            if missing:
                msg = (
                    f"project {project!r} differs from the remote ({missing[0]}); "
                    "run l16a push again"
                )
                raise ValueError(msg)
            plans.append((project, selected_models))
        separated: list[str] = []
        for project, plan_models in plans:
            self._separator.separate(project, plan_models, on_log)
            separated.append(project)
        return tuple(separated)
