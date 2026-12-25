"""Album manifest vocabulary."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field, replace
from enum import StrEnum
from pathlib import Path

from l16a.domain.thumbnail import ThumbnailLabel

_PROJECT_DISALLOWED = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_WHITESPACE = re.compile(r"\s+")


class SourceRole(StrEnum):
    """Inputs that audiost consumes for one project."""

    STUDIO = "studio"
    ATMOS = "atmos"
    SONY_360RA = "360ra"

    @property
    def project_stem(self) -> str:
        """Return the base filename gomusic writes for this role."""
        if self is SourceRole.ATMOS:
            return "dolby"
        if self is SourceRole.SONY_360RA:
            return "360ra"
        return "studio"

    @property
    def source_extensions(self) -> frozenset[str]:
        """Return the file extensions accepted for this role's source file."""
        if self is SourceRole.STUDIO:
            return frozenset({".flac", ".wav", ".mp3", ".m4a"})
        if self is SourceRole.ATMOS:
            return frozenset({".m4a"})
        return frozenset({".mp4", ".m4a", ".mhas"})


@dataclass(frozen=True, slots=True)
class TrackSource:
    """Provider and external id that resolve one source role."""

    provider: str
    id: str

    def __post_init__(self) -> None:
        """Normalize the provider and validate both fields."""
        provider = self.provider.strip().lower()
        track_id = self.id.strip()
        if not provider:
            msg = "source provider must not be empty"
            raise ValueError(msg)
        if not track_id:
            msg = "source id must not be empty"
            raise ValueError(msg)
        object.__setattr__(self, "provider", provider)
        object.__setattr__(self, "id", track_id)


@dataclass(frozen=True, slots=True)
class TrackSources:
    """Resolved provider ids for the source roles of a track."""

    studio: TrackSource | None = None
    atmos: TrackSource | None = None
    sony_360ra: TrackSource | None = None

    def for_role(self, role: SourceRole) -> TrackSource | None:
        """Return the source for `role`, if present."""
        if role is SourceRole.STUDIO:
            return self.studio
        if role is SourceRole.ATMOS:
            return self.atmos
        return self.sony_360ra

    def items(self) -> tuple[tuple[SourceRole, TrackSource], ...]:
        """Return the present sources in role order."""
        entries: list[tuple[SourceRole, TrackSource]] = []
        if self.studio is not None:
            entries.append((SourceRole.STUDIO, self.studio))
        if self.atmos is not None:
            entries.append((SourceRole.ATMOS, self.atmos))
        if self.sony_360ra is not None:
            entries.append((SourceRole.SONY_360RA, self.sony_360ra))
        return tuple(entries)

    def is_empty(self) -> bool:
        """Report whether no role has a resolved source."""
        return self.studio is None and self.atmos is None and self.sony_360ra is None


@dataclass(frozen=True, slots=True)
class TrackVersion:
    """One publication of a track: a label over an audio file."""

    label: ThumbnailLabel
    audio: Path


def sanitize_project_name(value: str) -> str:
    """Return an ASCII, Windows-safe form of `value` suitable as a folder name."""
    decomposed = unicodedata.normalize("NFKD", value)
    ascii_value = decomposed.encode("ascii", "ignore").decode("ascii")
    cleaned = _PROJECT_DISALLOWED.sub("", ascii_value)
    return _WHITESPACE.sub(" ", cleaned).strip().rstrip(" .")


@dataclass(frozen=True, slots=True)
class Track:
    """One song, its sources, its project name and the versions to publish."""

    number: int
    title: str
    versions: tuple[TrackVersion, ...] = ()
    project: str | None = None
    sources: TrackSources = field(default_factory=TrackSources)

    def __post_init__(self) -> None:
        """Validate the track numbering, title and explicit project name."""
        if self.number < 1:
            msg = "track number must be a positive integer"
            raise ValueError(msg)
        if not self.title.strip():
            msg = "track title must not be empty"
            raise ValueError(msg)
        if self.project is not None:
            _validate_project_name(self.project)


def _validate_project_name(project: str) -> None:
    if not project or project.strip() != project:
        msg = "project must be a non-empty name without surrounding spaces"
        raise ValueError(msg)
    if not project.isascii():
        msg = f"project must be ASCII: {project!r}"
        raise ValueError(msg)
    if _PROJECT_DISALLOWED.search(project):
        msg = f"project contains characters not allowed in a file name: {project!r}"
        raise ValueError(msg)
    if project.endswith("."):
        msg = f"project must not end with a dot: {project!r}"
        raise ValueError(msg)
    if project in {".", ".."}:
        msg = f"project is not a valid folder name: {project!r}"
        raise ValueError(msg)


@dataclass(frozen=True, slots=True)
class Album:
    """Everything an album needs to resolve, acquire and publish its tracks."""

    artist: str
    title: str
    year: int
    cover: Path
    tracks: tuple[Track, ...]

    def __post_init__(self) -> None:
        """Validate the album metadata, the track list and unique project names."""
        if not self.artist.strip():
            msg = "artist must not be empty"
            raise ValueError(msg)
        if not self.title.strip():
            msg = "album title must not be empty"
            raise ValueError(msg)
        if not self.tracks:
            msg = "an album needs at least one track"
            raise ValueError(msg)
        seen: dict[str, int] = {}
        for track in self.tracks:
            name = self.project_name(track)
            if name in seen:
                first = seen[name]
                msg = (
                    f"duplicate project name {name!r} for tracks {first:02d} and {track.number:02d}"
                )
                raise ValueError(msg)
            seen[name] = track.number

    def release_name(self, track: Track, version: TrackVersion) -> str:
        """Return the shared file name for one track version, without extension."""
        return f"{self.artist} - {track.title} [{version.label.value}] ({track.number:02d})"

    def project_name(self, track: Track) -> str:
        """Return the explicit project name of `track`, or the default one."""
        if track.project is not None:
            return track.project
        raw = f"{track.number:02d}. {self.artist} - {track.title}"
        name = sanitize_project_name(raw)
        return name or f"{track.number:02d}"

    def with_resolved_projects(self) -> Album:
        """Return an album whose missing project names are filled in."""
        tracks = tuple(
            track if track.project is not None else replace(track, project=self.project_name(track))
            for track in self.tracks
        )
        return Album(
            artist=self.artist,
            title=self.title,
            year=self.year,
            cover=self.cover,
            tracks=tracks,
        )
