"""Audio measurement contract."""

from pathlib import Path
from typing import Protocol

from l16a.domain.render import Loudness


class LoudnessAnalyzer(Protocol):
    """Measure the loudness of an audio file."""

    def measure(self, audio: Path) -> Loudness:
        """Return the integrated loudness and true peak of `audio`."""
        ...
