"""Workspace metadata persistence contract."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from l16a.domain.workspace import Workspace


@dataclass(frozen=True, slots=True)
class WorkspaceEntry:
    """Stored workspace identified by its slug."""

    slug: str
    workspace: Workspace


class WorkspaceRepository(Protocol):
    """Load, list and persist workspaces in the local database."""

    def list_workspaces(self) -> tuple[WorkspaceEntry, ...]:
        """Return every stored workspace ordered by slug."""
        ...

    def exists(self, slug: str) -> bool:
        """Return whether `slug` exists."""
        ...

    def create(self, slug: str, name: str) -> Workspace:
        """Create an empty workspace or raise FileExistsError."""
        ...

    def load(self, slug: str) -> Workspace:
        """Return the workspace for `slug` or raise FileNotFoundError."""
        ...

    def save(self, slug: str, workspace: Workspace) -> None:
        """Persist `workspace` metadata under `slug`, preserving track ids."""
        ...
