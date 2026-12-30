"""Review screen vocabulary."""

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
    """Input and output audio files discovered for one audiost project."""

    audiost_project: str
    inputs: tuple[ReviewFile, ...]
    outputs: tuple[ReviewFile, ...]


REVIEW_STATE_VERSION = 1


@dataclass(frozen=True, slots=True)
class ReviewComment:
    """A note attached to one variant, optionally anchored to a timestamp."""

    id: str
    time_seconds: float | None
    text: str
    media_file_id: str | None = None


@dataclass(frozen=True, slots=True)
class ReviewLayoutRow:
    """One track row stored inside a saved layout."""

    file_id: str
    mute: bool = False
    solo: bool = False
    gain: float = 0.0
    balance: float = 0.0


@dataclass(frozen=True, slots=True)
class ReviewLayout:
    """A named layout saved for one track variant."""

    id: str
    name: str
    rows: tuple[ReviewLayoutRow, ...] = ()


@dataclass(frozen=True, slots=True)
class ReviewFormula:
    """A saved subtraction expression for one variant."""

    id: str
    add: tuple[str, ...]
    subtract: tuple[str, ...]
    name: str | None = None


def formula_expression_key(add: tuple[str, ...], subtract: tuple[str, ...]) -> str:
    """Return a stable key for the order-independent subtraction expression."""
    return "\x00".join(sorted(add)) + "\x01" + "\x00".join(sorted(subtract))


@dataclass(frozen=True, slots=True)
class ReviewVariantState:
    """Review data stored for one variant of a track."""

    comments: tuple[ReviewComment, ...] = ()
    layouts: tuple[ReviewLayout, ...] = ()
    formulas: tuple[ReviewFormula, ...] = ()


def _empty_track_map() -> dict[str, dict[str, ReviewVariantState]]:
    return {}


@dataclass(frozen=True, slots=True)
class ReviewState:
    """Per-workspace review state keyed by audiost project and variant."""

    version: int = REVIEW_STATE_VERSION
    tracks: dict[str, dict[str, ReviewVariantState]] = field(default_factory=_empty_track_map)


@dataclass(frozen=True, slots=True)
class WorkspaceSummary:
    """Compact workspace entry returned by the review API list endpoint."""

    slug: str
    name: str
    track_count: int
