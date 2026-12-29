"""Port for computing temporary audio subtractions."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from l16a.domain.subtraction import SubtractionExpression


@dataclass(frozen=True, slots=True)
class SubtractionAudio:
    """Metadata and file path of one computed virtual subtraction."""

    id: str
    duration_seconds: float
    sample_rate: int
    channels: int
    path: Path


class AudioSubtractor(Protocol):
    """Resolve terms and compute floating-point subtraction results."""

    def compute(self, expression: SubtractionExpression) -> SubtractionAudio:
        """Return the cached or newly computed audio for `expression`."""
        ...

    def audio_path(self, result_id: str) -> Path:
        """Return the audio file for a previously computed result."""
        ...
