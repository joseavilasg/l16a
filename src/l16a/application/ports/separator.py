"""Contract for running audiost separation on a remote runtime."""

from collections.abc import Callable, Sequence
from typing import Protocol

LogCallback = Callable[[str], None]


class Separator(Protocol):
    """Run separation for one audiost project and leave outputs on the remote."""

    def separate(
        self,
        project: str,
        models: Sequence[str],
        on_log: LogCallback | None = None,
    ) -> None:
        """Separate `project` with `models`, streaming the remote log to `on_log`."""
        ...
