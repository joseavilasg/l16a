"""Render one thumbnail from a specification."""

from pathlib import Path

from l16a.application.ports.thumbnail_renderer import ThumbnailRenderer
from l16a.domain.thumbnail import ThumbnailSpec


class RenderThumbnail:
    """Render a thumbnail and return the written path."""

    def __init__(self, renderer: ThumbnailRenderer) -> None:
        """Store the renderer used by this use case."""
        self._renderer = renderer

    def execute(self, spec: ThumbnailSpec, output: Path) -> Path:
        """Render `spec` into `output`."""
        output.parent.mkdir(parents=True, exist_ok=True)
        self._renderer.render(spec, output)
        return output
