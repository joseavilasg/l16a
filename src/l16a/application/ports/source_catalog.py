"""Source catalog port backed by gomusic."""

from __future__ import annotations

from typing import Protocol

from l16a.domain.source_catalog import (
    ProviderCapability,
    SourceAlbum,
    SourceSearchReport,
)


class SourceCatalogPort(Protocol):
    """Query providers, search candidates and resolve albums."""

    def providers(self) -> tuple[ProviderCapability, ...]:
        """Return every provider with its login and quality capabilities."""
        ...

    def search(
        self,
        query: str,
        kind: str = "track",
        providers: tuple[str, ...] = (),
        page: int = 0,
        limit: int = 20,
    ) -> SourceSearchReport:
        """Search candidates across the requested or all providers."""
        ...

    def album(self, provider: str, album_id: str, variant: str) -> SourceAlbum:
        """Return one album and its normalized tracklist."""
        ...
