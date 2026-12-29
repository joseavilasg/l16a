"""Receives the progress of a workspace build."""

from typing import Protocol

from l16a.domain.progress import RenderProgress
from l16a.domain.render import RenderResult


class BuildObserver(Protocol):
    """Observe each version while a workspace is being built."""

    def version_started(self, name: str, duration_seconds: float) -> None:
        """Report that `name` is about to encode, with its total duration."""
        ...

    def progress(self, progress: RenderProgress) -> None:
        """Forward one encoder position."""
        ...

    def version_finished(self, result: RenderResult) -> None:
        """Report that one version finished encoding."""
        ...
