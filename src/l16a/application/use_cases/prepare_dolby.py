"""Generate the local Dolby Atmos work artifacts before pushing to Teldrive."""

from dataclasses import dataclass
from pathlib import Path

from l16a.application.ports.dolby_preparer import DolbyPreparer
from l16a.application.selection import select_tracks
from l16a.domain.album import Album


@dataclass(frozen=True, slots=True)
class PrepareResult:
    """Projects prepared with the local DRP and projects without a Dolby source."""

    prepared: tuple[str, ...]
    skipped: tuple[str, ...]


class PrepareDolby:
    """Run audiost's Dolby preparation for the selected tracks."""

    def __init__(self, preparer: DolbyPreparer, input_dir: Path) -> None:
        """Store the preparer port and the audiost input directory."""
        self._preparer = preparer
        self._input_dir = input_dir

    def execute(
        self,
        album: Album,
        track_number: int | None = None,
        *,
        force: bool = False,
    ) -> PrepareResult:
        """Prepare every selected project that has a dolby source."""
        prepared: list[str] = []
        skipped: list[str] = []
        for track in select_tracks(album, track_number):
            project = album.project_name(track)
            project_dir = self._input_dir / project
            if not project_dir.is_dir():
                msg = f"project folder not found: {project_dir}; run l16a acquire first"
                raise FileNotFoundError(msg)
            if not (project_dir / "dolby.m4a").is_file():
                skipped.append(project)
                continue
            self._preparer.prepare(project, force=force)
            work = project_dir / "_atmos_work"
            if not (work / "dolby_channel.wav").is_file():
                msg = f"audiost did not produce _atmos_work for project {project!r}"
                raise RuntimeError(msg)
            prepared.append(project)
        return PrepareResult(prepared=tuple(prepared), skipped=tuple(skipped))
