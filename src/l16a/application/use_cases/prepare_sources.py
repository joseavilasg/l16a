"""Generate local audiost source artifacts before pushing to Teldrive."""

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from l16a.application.ports.profiles import ProfileStageSync
from l16a.application.ports.source_preparer import SourcePreparer
from l16a.application.selection import select_tracks
from l16a.application.separation import local_stages
from l16a.domain.separation import SONY360RA_PAIRS, Stage
from l16a.domain.workspace import Track, Workspace


@dataclass(frozen=True, slots=True)
class PrepareResult:
    """Projects prepared locally and projects without local sources."""

    prepared: tuple[str, ...]
    skipped: tuple[str, ...]


class PrepareSources:
    """Run audiost Dolby and 360RA preparation locally for selected tracks."""

    def __init__(
        self,
        preparer: SourcePreparer,
        profiles: ProfileStageSync,
        input_dir: Path,
    ) -> None:
        """Store the preparer port, the profiles port and the audiost input directory."""
        self._preparer = preparer
        self._profiles = profiles
        self._input_dir = input_dir

    def execute(
        self,
        workspace: Workspace,
        track_number: int | None = None,
        *,
        force: bool = False,
        on_output: Callable[[str], None] | None = None,
    ) -> PrepareResult:
        """Prepare every selected audiost project with a Dolby or 360RA source."""
        prepared: list[str] = []
        skipped: list[str] = []
        for track in select_tracks(workspace, track_number):
            audiost_project = workspace.audiost_project_name(track)
            if self._prepare_project(workspace, track, force, on_output):
                prepared.append(audiost_project)
            else:
                skipped.append(audiost_project)
        return PrepareResult(prepared=tuple(prepared), skipped=tuple(skipped))

    def _prepare_project(
        self,
        workspace: Workspace,
        track: Track,
        force: bool,
        on_output: Callable[[str], None] | None,
    ) -> bool:
        audiost_project = workspace.audiost_project_name(track)
        project_dir = self._input_dir / audiost_project
        if not project_dir.is_dir():
            msg = f"audiost project folder not found: {project_dir}; run l16a acquire first"
            raise FileNotFoundError(msg)
        stages = local_stages(project_dir)
        did_work = False
        if Stage.ATMOS in stages:
            self._announce(on_output, f"{audiost_project}: Dolby/Atmos")
            self._preparer.prepare_dolby(audiost_project, force=force, on_output=on_output)
            self._validate_dolby(project_dir, audiost_project)
            did_work = True
        if Stage.SONY360RA in stages:
            self._announce(on_output, f"{audiost_project}: 360RA")
            self._profiles.materialize(audiost_project)
            if not self._profiles.active_names(audiost_project, "360ra"):
                msg = f"no 360RA profiles configured for project {audiost_project!r}"
                raise ValueError(msg)
            self._preparer.prepare_360ra(audiost_project, on_output=on_output)
            self._validate_360ra(project_dir, audiost_project)
            did_work = True
        return did_work

    @staticmethod
    def _announce(on_output: Callable[[str], None] | None, line: str) -> None:
        if on_output is not None:
            on_output(line)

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
        for pair in SONY360RA_PAIRS:
            expected = work / f"360ra_pair_{pair}.wav"
            if not expected.is_file():
                msg = f"audiost did not produce 360RA pair {expected.name} for project {project!r}"
                raise RuntimeError(msg)
