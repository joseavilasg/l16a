"""Receives the progress of an album acquisition."""

from pathlib import Path
from typing import Protocol

from l16a.domain.album import SourceRole


class AcquireObserver(Protocol):
    """Observe each source file while an album is being acquired."""

    def file_started(self, project: str, role: SourceRole) -> None:
        """Report that a source file for `project` and `role` is about to download."""
        ...

    def file_finished(self, role: SourceRole, path: Path) -> None:
        """Report that the file for `role` was written at `path`."""
        ...

    def file_reused(self, project: str, role: SourceRole, path: Path) -> None:
        """Report that an existing source file was reused for `project` and `role`."""
        ...
