"""Application service coordinating profile validation, storage and materialization."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path

from l16a.application.ports.profiles import (
    ProfileMaterializer,
    ProfileStore,
)
from l16a.domain.profile import (
    ProfileEntry,
    ProfileLayout,
    ProfileRevision,
)


class ProfilesService:
    """Validate profile definitions against layouts and keep audiost files in sync."""

    def __init__(
        self,
        store: ProfileStore,
        layouts: Mapping[str, ProfileLayout],
        materializers: Mapping[str, ProfileMaterializer],
    ) -> None:
        """Store the persistence adapter, source layouts and materializers."""
        self._store = store
        self._layouts = dict(layouts)
        self._materializers = dict(materializers)

    def sources(self) -> tuple[str, ...]:
        """Return the supported profile source keys."""
        return tuple(self._layouts)

    def layout(self, source: str) -> ProfileLayout:
        """Return the layout for `source` or raise LookupError."""
        layout = self._layouts.get(source)
        if layout is None:
            msg = f"unsupported profile source: {source!r}"
            raise LookupError(msg)
        return layout

    def list_active(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return active profiles for one project and source."""
        self.layout(source)
        return self._store.list_active(audiost_project, source)

    def list_archived(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return archived profiles for one project and source."""
        self.layout(source)
        return self._store.list_archived(audiost_project, source)

    def history(
        self,
        audiost_project: str,
        source: str,
        profile_id: int,
    ) -> tuple[ProfileRevision, ...]:
        """Return revisions for one profile."""
        self.layout(source)
        return self._store.history(audiost_project, source, profile_id)

    def create(
        self,
        audiost_project: str,
        source: str,
        name: str,
        primary: Sequence[str],
    ) -> ProfileEntry:
        """Validate and create a profile, then materialize its source."""
        profile = self.layout(source).build(name, primary)
        entry = self._store.create(audiost_project, source, profile)
        self._materialize_source(audiost_project, source)
        return entry

    def update(
        self,
        audiost_project: str,
        source: str,
        profile_id: int,
        name: str,
        primary: Sequence[str],
    ) -> ProfileEntry:
        """Validate and update an active profile, then materialize its source."""
        profile = self.layout(source).build(name, primary)
        entry = self._store.update(audiost_project, source, profile_id, profile)
        self._materialize_source(audiost_project, source)
        return entry

    def delete(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Soft-delete a profile, then materialize its source."""
        self.layout(source)
        entry = self._store.delete(audiost_project, source, profile_id)
        self._materialize_source(audiost_project, source)
        return entry

    def restore(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Restore a soft-deleted profile, then materialize its source."""
        self.layout(source)
        entry = self._store.restore(audiost_project, source, profile_id)
        self._materialize_source(audiost_project, source)
        return entry

    def active_names(self, audiost_project: str, source: str) -> tuple[str, ...]:
        """Return active profile names for one project and source."""
        return tuple(entry.name for entry in self.list_active(audiost_project, source))

    def materialize(self, audiost_project: str) -> tuple[Path, ...]:
        """Materialize every configured source snapshot for `audiost_project`."""
        paths: list[Path] = []
        for source in self._materializers:
            path = self._materialize_source(audiost_project, source)
            if path is not None:
                paths.append(path)
        return tuple(paths)

    def _materialize_source(self, audiost_project: str, source: str) -> Path | None:
        materializer = self._materializers.get(source)
        if materializer is None:
            return None
        profiles = tuple(
            entry.profile for entry in self._store.list_active(audiost_project, source)
        )
        return materializer.materialize(audiost_project, profiles)
