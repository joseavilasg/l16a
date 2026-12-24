"""Contract for running audiost separation on a remote runtime."""

from collections.abc import Callable, Sequence
from typing import Protocol

from l16a.domain.separation import ModelWork

LogCallback = Callable[[str], None]


class Separator(Protocol):
    """Run separation for one audiost project and leave outputs on the remote."""

    def separate(
        self,
        project: str,
        models: Sequence[ModelWork],
        on_log: LogCallback | None = None,
    ) -> None:
        """Run the `models` work plan and stream the remote log to `on_log`."""
        ...
