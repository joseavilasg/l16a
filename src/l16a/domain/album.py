"""Album manifest vocabulary."""

from dataclasses import dataclass
from pathlib import Path

from l16a.domain.thumbnail import ThumbnailLabel


@dataclass(frozen=True, slots=True)
class TrackVersion:
    """One publication of a track: a label over an audio file."""

    label: ThumbnailLabel
    audio: Path


@dataclass(frozen=True, slots=True)
class Track:
    """One song and the versions to publish."""

    number: int
    title: str
    versions: tuple[TrackVersion, ...]

    def __post_init__(self) -> None:
        """Validate the track numbering, title and versions."""
        if self.number < 1:
            msg = "track number must be a positive integer"
            raise ValueError(msg)
        if not self.title.strip():
            msg = "track title must not be empty"
            raise ValueError(msg)
        if not self.versions:
            msg = "a track needs at least one version"
            raise ValueError(msg)


@dataclass(frozen=True, slots=True)
class Album:
    """Everything an album needs to build its outputs."""

    artist: str
    title: str
    year: int
    cover: Path
    tracks: tuple[Track, ...]

    def __post_init__(self) -> None:
        """Validate the album metadata and track list."""
        if not self.artist.strip():
            msg = "artist must not be empty"
            raise ValueError(msg)
        if not self.title.strip():
            msg = "album title must not be empty"
            raise ValueError(msg)
        if not self.tracks:
            msg = "an album needs at least one track"
            raise ValueError(msg)

    def release_name(self, track: Track, version: TrackVersion) -> str:
        """Return the shared file name for one track version, without extension."""
        return f"{self.artist} - {track.title} [{version.label.value}] ({track.number:02d})"
