"""Contract for generating audiost Atmos work artifacts locally."""

from typing import Protocol


class DolbyPreparer(Protocol):
    """Generate the `_atmos_work` artifacts of one project with the local DRP."""

    def prepare(self, project: str, *, force: bool = False) -> None:
        """Run audiost's Dolby preparation for `project`."""
        ...
