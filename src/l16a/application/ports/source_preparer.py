"""Contract for generating local audiost source artifacts."""

from typing import Protocol


class SourcePreparer(Protocol):
    """Generate Dolby Atmos and 360RA work artifacts for one project."""

    def prepare_dolby(self, project: str, *, force: bool = False) -> None:
        """Run audiost's Dolby preparation for `project`."""
        ...

    def prepare_360ra(self, project: str) -> None:
        """Run audiost's 360RA preparation for `project`."""
        ...
