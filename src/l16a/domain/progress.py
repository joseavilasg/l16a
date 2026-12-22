"""Progress reported while a video is being encoded."""

from collections.abc import Callable
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class RenderProgress:
    """How far the encoder has advanced."""

    elapsed_seconds: float
    speed: float | None


type ProgressCallback = Callable[[RenderProgress], None]
