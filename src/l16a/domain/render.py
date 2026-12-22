"""Render specifications and loudness values."""

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True, slots=True)
class Loudness:
    """Integrated loudness and true peak of an audio file."""

    integrated_lufs: float
    true_peak_db: float


@dataclass(frozen=True, slots=True)
class RenderResult:
    """Outcome of one render."""

    output: Path
    gain_db: float
    measured: Loudness | None


@dataclass(frozen=True, slots=True)
class RenderSpec:
    """Inputs for one video render."""

    image: Path
    audio: Path
    output: Path
    target_lufs: float = -14.0
    true_peak_db: float = -1.0
    gain_db: float | None = None

    def __post_init__(self) -> None:
        """Validate the loudness targets and the output container."""
        if self.target_lufs > 0:
            msg = "target_lufs must be zero or negative"
            raise ValueError(msg)
        if self.true_peak_db > 0:
            msg = "true_peak_db must be zero or negative"
            raise ValueError(msg)
        if self.output.suffix.lower() != ".mp4":
            msg = f"output must be an .mp4 file, got {self.output.suffix or 'no suffix'}"
            raise ValueError(msg)

    @property
    def gain_to_target(self) -> float | None:
        """Return the gain the caller forced, if any."""
        return self.gain_db
