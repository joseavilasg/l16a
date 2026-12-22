"""Video rendering contract."""

from typing import Protocol

from l16a.domain.progress import ProgressCallback
from l16a.domain.render import RenderSpec


class VideoRenderer(Protocol):
    """Write one video from a still image and an audio track."""

    def render(
        self,
        spec: RenderSpec,
        gain_db: float,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        """Render `spec` at the given constant gain."""
        ...
