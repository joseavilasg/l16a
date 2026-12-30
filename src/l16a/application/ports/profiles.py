"""Contracts for source profiles, their persistence and materialization."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

from l16a.domain.profile import (
    Profile,
    ProfileEntry,
    ProfileLayout,
    ProfileRevision,
)


class ProfileStore(Protocol):
    """Persistence for profiles of one audiost project and source."""

    def list_active(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return the active profiles for one project and source."""
        ...

    def list_archived(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return the soft-deleted profiles for one project and source."""
        ...

    def create(self, audiost_project: str, source: str, profile: Profile) -> ProfileEntry:
        """Create an active profile and record its first revision."""
        ...

    def update(
        self,
        audiost_project: str,
        source: str,
        profile_id: int,
        profile: Profile,
    ) -> ProfileEntry:
        """Update an active profile and append a revision."""
        ...

    def delete(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Soft-delete a profile and append a revision."""
        ...

    def restore(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Restore a soft-deleted profile and append a revision."""
        ...

    def history(
        self,
        audiost_project: str,
        source: str,
        profile_id: int,
    ) -> tuple[ProfileRevision, ...]:
        """Return the revisions of one profile ordered from oldest to newest."""
        ...


class ProfileMaterializer(Protocol):
    """Write the source-specific snapshot consumed by audiost."""

    source: str

    def materialize(self, audiost_project: str, profiles: Sequence[Profile]) -> Path | None:
        """Write the source config for `audiost_project` from active profiles."""
        ...


class ProfileStageSync(Protocol):
    """Stage-facing profile synchronization needed by audiost operations."""

    def materialize(self, audiost_project: str) -> tuple[Path, ...]:
        """Materialize every profile source configured for `audiost_project`."""
        ...

    def active_names(self, audiost_project: str, source: str) -> tuple[str, ...]:
        """Return active profile names for one project and source."""
        ...


class ProfilesPort(ProfileStageSync, Protocol):
    """Full profile manager used by the review API."""

    def sources(self) -> tuple[str, ...]:
        """Return the supported profile source keys."""
        ...

    def layout(self, source: str) -> ProfileLayout:
        """Return the layout for `source`."""
        ...

    def list_active(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return active profiles for one project and source."""
        ...

    def list_archived(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return archived profiles for one project and source."""
        ...

    def history(
        self,
        audiost_project: str,
        source: str,
        profile_id: int,
    ) -> tuple[ProfileRevision, ...]:
        """Return revisions for one profile."""
        ...

    def create(
        self,
        audiost_project: str,
        source: str,
        name: str,
        primary: Sequence[str],
    ) -> ProfileEntry:
        """Validate and create a profile."""
        ...

    def update(
        self,
        audiost_project: str,
        source: str,
        profile_id: int,
        name: str,
        primary: Sequence[str],
    ) -> ProfileEntry:
        """Validate and update an active profile."""
        ...

    def delete(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Soft-delete a profile."""
        ...

    def restore(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Restore a soft-deleted profile."""
        ...
