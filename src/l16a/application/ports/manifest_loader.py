"""Workspace manifest loading contract."""

from pathlib import Path
from typing import Protocol

from l16a.domain.workspace import Workspace


class ManifestLoader(Protocol):
    """Read a workspace manifest from disk."""

    def load(self, path: Path) -> Workspace:
        """Return the workspace described by the manifest at `path`."""
        ...
