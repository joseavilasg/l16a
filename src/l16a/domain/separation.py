"""Work required to separate one audiost project."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

REALITY_AUDIO_PAIRS: tuple[str, ...] = tuple(
    f"{channel}-{channel + 1}" for channel in range(1, 24, 2)
)


class Stage(StrEnum):
    """Source stages processed by audiost."""

    STUDIO = "studio"
    ATMOS = "atmos"
    REALITY_AUDIO = "360ra"

    @property
    def display_name(self) -> str:
        """Return the human-readable stage name."""
        if self is Stage.STUDIO:
            return "Studio"
        if self is Stage.ATMOS:
            return "Dolby Atmos"
        return "360RA"

    @property
    def input_patterns(self) -> tuple[str, ...]:
        """Return the relative patterns of inputs this stage reads."""
        if self is Stage.STUDIO:
            return ("studio.*", "_studio_work/**")
        if self is Stage.ATMOS:
            return ("dolby.*", "_atmos_work/**")
        return ("360ra.*", "_360ra_work/**")


@dataclass(frozen=True, slots=True)
class ModelWork:
    """Stages that still need to run for one audiost model."""

    model: str
    stages: tuple[Stage, ...]

    @property
    def input_patterns(self) -> tuple[str, ...]:
        """Return every input pattern required by this model's stages."""
        patterns: list[str] = []
        for stage in self.stages:
            for pattern in stage.input_patterns:
                if pattern not in patterns:
                    patterns.append(pattern)
        return tuple(patterns)


@dataclass(frozen=True, slots=True)
class SeparationPlan:
    """Models and stages to run for one audiost project."""

    audiost_project: str
    models: tuple[ModelWork, ...]

    @property
    def input_patterns(self) -> tuple[str, ...]:
        """Return every input pattern required by the plan."""
        patterns: list[str] = []
        for work in self.models:
            for pattern in work.input_patterns:
                if pattern not in patterns:
                    patterns.append(pattern)
        return tuple(patterns)
