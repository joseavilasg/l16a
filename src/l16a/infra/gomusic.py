"""Gomusic adapters for matching tracks and downloading audio."""

import json
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from l16a.application.ports.audio_downloader import DownloadRequest, DownloadResult
from l16a.domain.match import (
    MatchCandidate,
    MatchReport,
    MatchResolution,
    MatchStatus,
    ProviderReport,
    ProviderState,
    TrackMatch,
)
from l16a.domain.workspace import Track, Workspace
from l16a.infra.process import CommandRunner, SubprocessRunner, ensure_success


@dataclass(frozen=True, slots=True)
class GomusicConfig:
    """How to invoke the gomusic executable."""

    executable: str = "gomusic"
    config: Path | None = None
    working_dir: Path | None = None

    def resolved_working_dir(self) -> Path | None:
        """Return the working directory; gomusic keeps its database there."""
        if self.working_dir is not None:
            return self.working_dir
        if self.config is not None:
            return self.config.parent
        executable = Path(self.executable)
        if executable.parent.as_posix() != ".":
            return executable.parent
        return None


class _CandidateSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    provider: str
    provider_id: str = Field(alias="id")
    title: str = ""
    album: str = ""
    quality: str = ""
    variant: str = ""


def _empty_candidates() -> list[_CandidateSchema]:
    return []


class _ResolutionSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    status: MatchStatus
    provider: str | None = None
    provider_id: str | None = Field(default=None, alias="id")
    quality: str = ""
    candidates: list[_CandidateSchema] = Field(default_factory=_empty_candidates)


def _missing_resolution() -> _ResolutionSchema:
    return _ResolutionSchema(status=MatchStatus.MISSING)


class _TrackSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    number: int
    title: str
    studio: _ResolutionSchema
    atmos: _ResolutionSchema
    sony_360ra: _ResolutionSchema = Field(default_factory=_missing_resolution, alias="360ra")


class _ProviderSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str
    status: ProviderState
    reason: str = ""


def _empty_providers() -> list[_ProviderSchema]:
    return []


class _MatchResponseSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    providers: list[_ProviderSchema] = Field(default_factory=_empty_providers)
    tracks: list[_TrackSchema]


class GomusicMatcher:
    """Resolve the studio, Atmos and 360RA ids of a workspace through gomusic."""

    def __init__(
        self,
        config: GomusicConfig | None = None,
        runner: CommandRunner | None = None,
    ) -> None:
        """Store the executable configuration and the command runner."""
        self._config = config if config is not None else GomusicConfig()
        self._runner = runner if runner is not None else SubprocessRunner()

    def match(self, workspace: Workspace, providers: tuple[str, ...]) -> MatchReport:
        """Return the gomusic match report for each release in `workspace`."""
        groups: dict[tuple[str, str, int], list[Track]] = {}
        for track in workspace.tracks:
            key = (track.artist, track.album, track.year)
            groups.setdefault(key, []).append(track)
        provider_states: dict[str, tuple[ProviderState, str]] = {}
        tracks: list[TrackMatch] = []
        for (artist, album, year), group_tracks in groups.items():
            schema = self._match_release(artist, album, year, group_tracks, providers)
            for item in schema.providers:
                previous = provider_states.get(item.name)
                if previous is None:
                    provider_states[item.name] = (item.status, item.reason)
                elif (
                    previous[0] is ProviderState.UNAVAILABLE
                    or item.status is ProviderState.UNAVAILABLE
                ):
                    reason = previous[1] or item.reason
                    provider_states[item.name] = (ProviderState.UNAVAILABLE, reason)
            tracks.extend(
                TrackMatch(
                    number=item.number,
                    title=item.title,
                    studio=_to_resolution(item.studio),
                    atmos=_to_resolution(item.atmos),
                    sony_360ra=_to_resolution(item.sony_360ra),
                )
                for item in schema.tracks
            )
        return MatchReport(
            providers=tuple(
                ProviderReport(name=name, state=state, reason=reason)
                for name, (state, reason) in provider_states.items()
            ),
            tracks=tuple(tracks),
        )

    def _match_release(
        self,
        artist: str,
        album: str,
        year: int,
        tracks: list[Track],
        providers: tuple[str, ...],
    ) -> _MatchResponseSchema:
        payload = json.dumps(
            {
                "artist": artist,
                "album": album,
                "year": year,
                "tracks": [{"number": track.number, "title": track.title} for track in tracks],
            }
        )
        arguments = [
            *self._base_arguments(),
            "match",
            "--providers",
            ",".join(providers),
        ]
        output = self._runner.run(arguments, stdin=payload, cwd=self._config.resolved_working_dir())
        ensure_success(output, arguments)
        try:
            return _MatchResponseSchema.model_validate_json(output.stdout)
        except ValidationError as error:
            msg = f"invalid gomusic match output: {error}"
            raise RuntimeError(msg) from error

    def _base_arguments(self) -> list[str]:
        arguments = [self._config.executable]
        if self._config.config is not None:
            arguments.extend(["-c", str(self._config.config)])
        return arguments


def _to_resolution(schema: _ResolutionSchema) -> MatchResolution:
    return MatchResolution(
        status=schema.status,
        provider=schema.provider,
        id=schema.provider_id,
        quality=schema.quality,
        candidates=tuple(
            MatchCandidate(
                provider=candidate.provider,
                id=candidate.provider_id,
                title=candidate.title,
                album=candidate.album,
                quality=candidate.quality,
                variant=candidate.variant,
            )
            for candidate in schema.candidates
        ),
    )


class GomusicDownloader:
    """Download one provider track with gomusic in headless mode."""

    def __init__(
        self,
        config: GomusicConfig | None = None,
        runner: CommandRunner | None = None,
    ) -> None:
        """Store the executable configuration and the command runner."""
        self._config = config if config is not None else GomusicConfig()
        self._runner = runner if runner is not None else SubprocessRunner()

    def download(self, request: DownloadRequest) -> DownloadResult:
        """Run gomusic and return the path it reports for `request`."""
        arguments = [
            *self._base_arguments(),
            "dl",
            "--no-tui",
            "--provider",
            request.provider,
            "--id",
            request.track_id,
            "--out",
            str(request.output_dir),
            "--name",
            request.name,
        ]
        output = self._runner.run(arguments, cwd=self._config.resolved_working_dir())
        ensure_success(output, arguments)
        lines = [line.strip() for line in output.stdout.splitlines() if line.strip()]
        if not lines:
            msg = "gomusic did not report a downloaded path"
            raise RuntimeError(msg)
        path = Path(lines[-1])
        if not path.is_file():
            msg = f"gomusic reported a missing file: {path}"
            raise RuntimeError(msg)
        return DownloadResult(path=path)

    def _base_arguments(self) -> list[str]:
        arguments = [self._config.executable]
        if self._config.config is not None:
            arguments.extend(["-c", str(self._config.config)])
        return arguments
