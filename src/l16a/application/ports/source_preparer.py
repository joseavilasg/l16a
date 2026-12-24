"""Contract for generating local audiost source artifacts."""

from collections.abc import Callable
from typing import Protocol

OutputCallback = Callable[[str], None]


class SourcePreparer(Protocol):
    """Generate Dolby Atmos and 360RA work artifacts for one project."""

    def prepare_dolby(
        self,
        project: str,
        *,
        force: bool = False,
        on_output: OutputCallback | None = None,
    ) -> None:
        """Run audiost's Dolby preparation for `project`."""
        ...

    def prepare_360ra(self, project: str, *, on_output: OutputCallback | None = None) -> None:
        """Run audiost's 360RA preparation for `project`."""
        ...
