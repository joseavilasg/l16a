"""Workspace manifest persistence contract."""

from pathlib import Path
from typing import Protocol

from l16a.domain.workspace import Workspace


class ManifestWriter(Protocol):
    """Write a workspace back to its manifest file."""

    def save(self, path: Path, workspace: Workspace) -> None:
        """Persist `workspace` at `path`."""
        ...
