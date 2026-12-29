"""Receives the progress of a workspace acquisition."""

from pathlib import Path
from typing import Protocol

from l16a.domain.workspace import SourceRole


class AcquireObserver(Protocol):
    """Observe each source file while a workspace is being acquired."""

    def file_started(self, audiost_project: str, role: SourceRole) -> None:
        """Report that a source file for `audiost_project` and `role` will download."""
        ...

    def file_finished(self, role: SourceRole, path: Path) -> None:
        """Report that the file for `role` was written at `path`."""
        ...

    def file_reused(self, audiost_project: str, role: SourceRole, path: Path) -> None:
        """Report that an existing source file was reused for `audiost_project` and `role`."""
        ...
