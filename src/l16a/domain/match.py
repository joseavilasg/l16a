"""Provider match results for a workspace."""

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Final

from l16a.domain.workspace import TrackSource

DEFAULT_PROVIDERS: Final = ("tidal", "qobuz", "amazon")


class MatchStatus(StrEnum):
    """Outcome of resolving one source role."""

    MATCHED = "matched"
    AMBIGUOUS = "ambiguous"
    MISSING = "missing"


class ProviderState(StrEnum):
    """Whether a provider took part in a match run."""

    READY = "ready"
    UNAVAILABLE = "unavailable"


@dataclass(frozen=True, slots=True)
class MatchCandidate:
    """Provider track that could fill a role."""

    provider: str
    id: str
    title: str
    album: str = ""
    quality: str = ""
    variant: str = ""


@dataclass(frozen=True, slots=True)
class MatchResolution:
    """Outcome for one source role of one track."""

    status: MatchStatus
    provider: str | None = None
    id: str | None = None
    quality: str = ""
    candidates: tuple[MatchCandidate, ...] = ()

    def source(self) -> TrackSource | None:
        """Return the resolved source when the role matched a single track."""
        if self.status is not MatchStatus.MATCHED:
            return None
        if self.provider is None or self.id is None:
            return None
        return TrackSource(provider=self.provider, id=self.id)


def _missing_resolution() -> MatchResolution:
    return MatchResolution(status=MatchStatus.MISSING)


@dataclass(frozen=True, slots=True)
class TrackMatch:
    """Match outcome for one requested track."""

    number: int
    title: str
    studio: MatchResolution
    atmos: MatchResolution
    sony_360ra: MatchResolution = field(default_factory=_missing_resolution)


@dataclass(frozen=True, slots=True)
class ProviderReport:
    """Availability of one provider during the match."""

    name: str
    state: ProviderState
    reason: str = ""


@dataclass(frozen=True, slots=True)
class MatchReport:
    """Match outcome for a workspace and the providers that served it."""

    providers: tuple[ProviderReport, ...]
    tracks: tuple[TrackMatch, ...]
