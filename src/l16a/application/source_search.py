"""Cached source catalog service."""

from __future__ import annotations

import threading
from collections.abc import Mapping

from l16a.application.ports.source_catalog import SourceCatalogPort
from l16a.application.ports.source_roles import SourceRoleOrderPort
from l16a.domain.source_catalog import (
    ProviderCapability,
    ProviderState,
    SourceAlbum,
    SourceCatalogError,
    SourceSearchCandidate,
    SourceSearchReport,
    SourceSearchRequest,
)
from l16a.domain.workspace import SourceRole


class SourceSearchService:
    """Cache provider capabilities and search only usable providers."""

    def __init__(self, catalog: SourceCatalogPort, role_order: SourceRoleOrderPort) -> None:
        """Wrap the source catalog and read source role display order."""
        self._catalog = catalog
        self._role_order = role_order
        self._lock = threading.Lock()
        self._providers: tuple[ProviderCapability, ...] | None = None

    def providers(self, *, refresh: bool = False) -> tuple[ProviderCapability, ...]:
        """Return cached provider capabilities, probing gomusic at most once."""
        with self._lock:
            if self._providers is not None and not refresh:
                return self._providers
            providers = self._catalog.providers()
            self._providers = providers
            return providers

    def search(self, request: SourceSearchRequest) -> SourceSearchReport:
        """Search only providers whose login and account quality are ready."""
        capabilities = self.providers(refresh=request.refresh)
        return self._search_with(capabilities, request)

    def search_with_providers(
        self,
        request: SourceSearchRequest,
    ) -> tuple[tuple[ProviderCapability, ...], SourceSearchReport]:
        """Return cached capabilities and the search report in one call."""
        capabilities = self.providers(refresh=request.refresh)
        report = self._search_with(capabilities, request)
        return capabilities, report

    def album(self, provider: str, album_id: str, variant: str) -> SourceAlbum:
        """Resolve one album through the underlying catalog."""
        return self._catalog.album(provider=provider, album_id=album_id, variant=variant)

    def _search_with(
        self,
        capabilities: tuple[ProviderCapability, ...],
        request: SourceSearchRequest,
    ) -> SourceSearchReport:
        ready_ids = {
            provider.id for provider in capabilities if provider.state is ProviderState.READY
        }
        if request.providers:
            targets = tuple(provider for provider in request.providers if provider in ready_ids)
        else:
            targets = tuple(provider.id for provider in capabilities if provider.id in ready_ids)
        if not targets:
            return SourceSearchReport()
        report = self._catalog.search(
            query=request.query,
            kind=request.kind,
            providers=targets,
            page=request.page,
            limit=request.limit,
        )
        results = tuple(item for item in report.results if item.provider in ready_ids)
        if request.kind != "track":
            return SourceSearchReport(providers=report.providers, results=results)
        order = self._role_order.sort_order()
        missing_roles = [role.value for role in SourceRole if role.value not in order]
        if missing_roles:
            msg = f"source roles missing sort order: {', '.join(missing_roles)}"
            raise SourceCatalogError(msg)
        sorted_results = tuple(sorted(results, key=lambda item: _candidate_sort_key(item, order)))
        return SourceSearchReport(providers=report.providers, results=sorted_results)


def _candidate_sort_key(
    item: SourceSearchCandidate,
    role_order: Mapping[str, int],
) -> tuple[int, int, str, str, str, str]:
    track_number = item.track_number if item.track_number > 0 else 1_000_000
    role_rank = role_order[item.role.value] if item.role is not None else 1_000_000
    return (track_number, role_rank, item.provider, item.album, item.title, item.id)
