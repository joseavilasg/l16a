"""Review workspace vocabulary."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum


class ReviewFileArea(StrEnum):
    """Where an audio file lives in the audiost project."""

    INPUT = "input"
    POSTPROCESSED = "postprocessed"
    INFERENCE = "inference"


@dataclass(frozen=True, slots=True)
class ReviewArtifact:
    """Artifact manifest metadata attached to a reviewable audio file."""

    stage: str | None = None
    op: str | None = None
    source: str | None = None
    channels: tuple[str, ...] = ()
    channel_count: int | None = None
    model: str | None = None
    recipe: dict[str, object] | None = None


@dataclass(frozen=True, slots=True)
class ReviewFile:
    """One audio file available to the review workspace."""

    id: str
    name: str
    relative_path: str
    area: ReviewFileArea
    size_bytes: int
    channels: int | None = None
    artifact: ReviewArtifact | None = None


@dataclass(frozen=True, slots=True)
class ReviewCatalog:
    """Input and output audio files discovered for one project."""

    project: str
    inputs: tuple[ReviewFile, ...]
    outputs: tuple[ReviewFile, ...]


REVIEW_STATE_VERSION = 1


@dataclass(frozen=True, slots=True)
class ReviewComment:
    """A note attached to one variant, optionally anchored to a timestamp."""

    id: str
    time_seconds: float | None
    text: str
    track: str | None = None


@dataclass(frozen=True, slots=True)
class ReviewWorkspaceRow:
    """One track row stored inside a saved workspace."""

    file_id: str
    mute: bool = False
    solo: bool = False
    gain: float = 0.0
    balance: float = 0.0


@dataclass(frozen=True, slots=True)
class ReviewWorkspace:
    """A named workspace saved for one track variant."""

    id: str
    name: str
    rows: tuple[ReviewWorkspaceRow, ...] = ()


@dataclass(frozen=True, slots=True)
class ReviewVariantState:
    """Review data stored for one variant of a track."""

    comments: tuple[ReviewComment, ...] = ()
    workspaces: tuple[ReviewWorkspace, ...] = ()


def _empty_track_map() -> dict[str, dict[str, ReviewVariantState]]:
    return {}


@dataclass(frozen=True, slots=True)
class ReviewState:
    """Per-album review state keyed by track project and variant."""

    version: int = REVIEW_STATE_VERSION
    tracks: dict[str, dict[str, ReviewVariantState]] = field(default_factory=_empty_track_map)


@dataclass(frozen=True, slots=True)
class AlbumSummary:
    """Compact album entry returned by the review API list endpoint."""

    slug: str
    artist: str
    title: str
    year: int
    track_count: int
