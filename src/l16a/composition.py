"""Composition root for the command-line interface."""

from l16a.application.use_cases.render_thumbnail import RenderThumbnail
from l16a.infra.thumbnails.pillow_renderer import PillowThumbnailRenderer


def build_thumbnail_use_case() -> RenderThumbnail:
    """Build the thumbnail use case with its Pillow renderer."""
    return RenderThumbnail(PillowThumbnailRenderer())
