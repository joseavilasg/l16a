"""Generate local audiost source artifacts before pushing to Teldrive."""

from dataclasses import dataclass
from pathlib import Path

from l16a.application.ports.source_preparer import SourcePreparer
from l16a.application.selection import select_tracks
from l16a.application.separation import local_stages, reality_audio_profiles
from l16a.domain.album import Album
from l16a.domain.separation import Stage


@dataclass(frozen=True, slots=True)
class PrepareResult:
    """Projects prepared locally and projects without local sources."""

    prepared: tuple[str, ...]
    skipped: tuple[str, ...]


class PrepareSources:
    """Run audiost Dolby and 360RA preparation locally for selected tracks."""

    def __init__(self, preparer: SourcePreparer, input_dir: Path) -> None:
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
        """Prepare every selected project that has a Dolby or 360RA source."""
        prepared: list[str] = []
        skipped: list[str] = []
        for track in select_tracks(album, track_number):
            project = album.project_name(track)
            project_dir = self._input_dir / project
            if not project_dir.is_dir():
                msg = f"project folder not found: {project_dir}; run l16a acquire first"
                raise FileNotFoundError(msg)
            stages = local_stages(project_dir)
            did_work = False
            if Stage.ATMOS in stages:
                self._preparer.prepare_dolby(project, force=force)
                self._validate_dolby(project_dir, project)
                did_work = True
            if Stage.REALITY_AUDIO in stages:
                self._preparer.prepare_360ra(project)
                self._validate_360ra(project_dir, project)
                did_work = True
            if did_work:
                prepared.append(project)
            else:
                skipped.append(project)
        return PrepareResult(prepared=tuple(prepared), skipped=tuple(skipped))

    @staticmethod
    def _validate_dolby(project_dir: Path, project: str) -> None:
        work = project_dir / "_atmos_work"
        if not (work / "dolby_channel.wav").is_file():
            msg = f"audiost did not produce _atmos_work for project {project!r}"
            raise RuntimeError(msg)

    @staticmethod
    def _validate_360ra(project_dir: Path, project: str) -> None:
        work = project_dir / "_360ra_work"
        if not (work / "360ra_channels.wav").is_file():
            msg = f"audiost did not produce 360ra_channels.wav for project {project!r}"
            raise RuntimeError(msg)
        if not (work / "360ra_stereo.wav").is_file():
            msg = f"audiost did not produce 360ra_stereo.wav for project {project!r}"
            raise RuntimeError(msg)
        profiles = reality_audio_profiles(project_dir)
        for profile in profiles:
            for variant in ("primary", "rest"):
                expected = work / f"360ra_{profile}_{variant}.wav"
                if not expected.is_file():
                    msg = (
                        f"audiost did not produce 360RA variant {expected.name} "
                        f"for project {project!r}"
                    )
                    raise RuntimeError(msg)
