"""Provider source search vocabulary."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from l16a.domain.workspace import SourceRole

LOSSLESS_QUALITIES = frozenset({"CD", "HI_RES_96", "HI_RES_192"})
VARIANT_BY_ROLE = {
    SourceRole.STUDIO: "STANDARD",
    SourceRole.ATMOS: "DOLBY_ATMOS",
    SourceRole.SONY_360RA: "SONY_360RA",
}
ROLE_BY_VARIANT = {variant: role for role, variant in VARIANT_BY_ROLE.items()}


class SourceCatalogError(RuntimeError):
    """Raised when gomusic cannot answer a source catalog request."""


class ProviderState(StrEnum):
    """Whether a provider can supply sources for the workspace."""

    READY = "ready"
    UNAVAILABLE = "unavailable"


class ProviderSearchState(StrEnum):
    """Outcome of querying one provider during a search."""

    READY = "ready"
    UNAVAILABLE = "unavailable"


class SearchKind(StrEnum):
    """Entity kind supported by the source search."""

    TRACK = "track"
    ALBUM = "album"
    ARTIST = "artist"


def role_for_variant(value: str) -> SourceRole | None:
    """Return the source role for a gomusic variant name, if it maps to one."""
    return ROLE_BY_VARIANT.get(value.strip().upper())


@dataclass(frozen=True, slots=True)
class ProviderCapability:
    """One provider account and the qualities it can stream."""

    id: str
    name: str
    available: bool
    reason: str = ""
    subscription: str = ""
    variants: tuple[str, ...] = ()
    qualities: tuple[str, ...] = ()

    def supports_role(self, role: SourceRole) -> bool:
        """Return whether this provider offers the variant required by `role`."""
        return VARIANT_BY_ROLE[role] in self.variants

    def has_lossless(self) -> bool:
        """Return whether the account can stream at least CD lossless quality."""
        return any(quality in LOSSLESS_QUALITIES for quality in self.qualities)

    def quality_reason(self) -> str:
        """Return the reason the account quality cannot be used, if any."""
        if not self.qualities:
            return "account quality could not be verified"
        levels = ", ".join(self.qualities)
        if self.subscription.strip().lower() == "free":
            return f"Free account: {levels} only"
        return f"Account quality too low: {levels} only"

    def unavailable_reason(self) -> str:
        """Return why this provider cannot supply workspace sources, if it cannot."""
        if not self.available:
            return self.reason or "provider is not available"
        if not self.qualities:
            return "account quality could not be verified"
        if not self.has_lossless():
            return self.quality_reason()
        return ""

    @property
    def state(self) -> ProviderState:
        """Return the effective state derived from login and account quality."""
        if self.unavailable_reason():
            return ProviderState.UNAVAILABLE
        return ProviderState.READY

    def role_reason(self, role: SourceRole) -> str:
        """Return why this provider cannot fill `role`, or an empty string."""
        provider_reason = self.unavailable_reason()
        if provider_reason:
            return provider_reason
        if not self.supports_role(role):
            return f"{self.name} does not offer {role.value}"
        return ""

    def role_available(self, role: SourceRole) -> bool:
        """Return whether this provider can fill `role`."""
        return not self.role_reason(role)


@dataclass(frozen=True, slots=True)
class ProviderSearchStatus:
    """Per-provider result of one search call."""

    id: str
    status: ProviderSearchState
    reason: str = ""
    name: str = ""
    subscription: str = ""
    variants: tuple[str, ...] = ()
    qualities: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class SearchQuality:
    """Resolved stream quality of one candidate."""

    format: str = ""
    bitrate: int = 0
    sample_rate: float = 0.0
    bit_depth: int = 0
    codec: str = ""


@dataclass(frozen=True, slots=True)
class SourceSearchCandidate:
    """Normalized candidate returned by a source search."""

    provider: str
    kind: str
    id: str
    title: str
    artists: tuple[str, ...] = ()
    album: str = ""
    album_id: str = ""
    upc: str = ""
    isrc: str = ""
    track_count: int = 0
    track_number: int = 0
    duration_ms: int = 0
    variant: str = ""
    explicit: bool = False
    quality: SearchQuality | None = None
    url: str = ""

    @property
    def role(self) -> SourceRole | None:
        """Return the source role this candidate fills, if its variant maps to one."""
        return role_for_variant(self.variant)


@dataclass(frozen=True, slots=True)
class SourceSearchRequest:
    """Inputs for one source search call."""

    query: str
    kind: str = "album"
    providers: tuple[str, ...] = ()
    page: int = 0
    limit: int = 20
    refresh: bool = False


@dataclass(frozen=True, slots=True)
class SourceSearchReport:
    """Provider states and normalized candidates for one search call."""

    providers: tuple[ProviderSearchStatus, ...] = ()
    results: tuple[SourceSearchCandidate, ...] = ()


@dataclass(frozen=True, slots=True)
class SourceAlbumTrack:
    """One track of a normalized album tracklist."""

    number: int
    disc: int
    id: str
    title: str
    artists: tuple[str, ...] = ()
    duration_ms: int = 0
    isrc: str = ""
    explicit: bool = False
    variant: str = ""
    quality: SearchQuality | None = None
    url: str = ""


@dataclass(frozen=True, slots=True)
class SourceAlbum:
    """Normalized album metadata and tracklist."""

    provider: str
    id: str
    title: str
    artist: str = ""
    upc: str = ""
    year: int = 0
    cover_url: str = ""
    variant: str = ""
    explicit: bool = False
    quality: SearchQuality | None = None
    url: str = ""
    tracks: tuple[SourceAlbumTrack, ...] = ()
