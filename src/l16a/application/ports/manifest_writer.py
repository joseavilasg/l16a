"""Album manifest persistence contract."""

from pathlib import Path
from typing import Protocol

from l16a.domain.album import Album


class ManifestWriter(Protocol):
    """Write an album back to its manifest file."""

    def save(self, path: Path, album: Album) -> None:
        """Persist `album` at `path`."""
        ...
