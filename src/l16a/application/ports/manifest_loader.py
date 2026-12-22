"""Album manifest loading contract."""

from pathlib import Path
from typing import Protocol

from l16a.domain.album import Album


class ManifestLoader(Protocol):
    """Read an album manifest from disk."""

    def load(self, path: Path) -> Album:
        """Return the album described by the manifest at `path`."""
        ...
