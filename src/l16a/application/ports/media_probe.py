"""Media probing contract."""

from pathlib import Path
from typing import Protocol


class MediaProbe(Protocol):
    """Read basic properties of a media file."""

    def duration(self, audio: Path) -> float:
        """Return the duration of `audio` in seconds."""
        ...
