"""Thumbnail rendering contract."""

from pathlib import Path
from typing import Protocol

from l16a.domain.thumbnail import ThumbnailSpec


class ThumbnailRenderer(Protocol):
    """Render a thumbnail specification to a PNG file."""

    def render(self, spec: ThumbnailSpec, output: Path) -> None:
        """Render `spec` into `output`."""
        ...
