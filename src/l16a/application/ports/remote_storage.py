"""Remote storage contract used for Teldrive transits."""

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Protocol

StatsCallback = Callable[[str], None]


class RemoteStorage(Protocol):
    """Move project folders to and from a remote storage root."""

    def list_files(self, remote: str) -> dict[str, int]:
        """Return the relative file sizes under `remote`, or an empty map if absent."""
        ...

    def copy_to_remote(
        self,
        local: Path,
        remote: str,
        on_stats: StatsCallback | None = None,
    ) -> None:
        """Copy `local` to `remote` and verify every file arrived with its size."""
        ...

    def copy_from_remote(
        self,
        remote: str,
        local: Path,
        include: Sequence[str] = (),
        on_stats: StatsCallback | None = None,
    ) -> None:
        """Copy `remote` into `local`, optionally filtered, and verify the result."""
        ...
