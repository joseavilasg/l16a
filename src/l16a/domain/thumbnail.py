"""Thumbnail specifications and labels."""

from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path


class ThumbnailSize(StrEnum):
    """Output resolution, named by frame height."""

    STANDARD = "1080p"
    QHD = "1440p"
    UHD = "2160p"

    @property
    def width(self) -> int:
        """Return the frame width for this resolution."""
        return _SIZE_WIDTHS[self]


_SIZE_WIDTHS: dict[ThumbnailSize, int] = {
    ThumbnailSize.STANDARD: 1920,
    ThumbnailSize.QHD: 2560,
    ThumbnailSize.UHD: 3840,
}


class ThumbnailLabel(StrEnum):
    """Content label printed in the left bar."""

    INSTRUMENTAL = "INSTRUMENTAL"
    VOCALS_ONLY = "VOCALS ONLY"
    ACAPELLA = "ACAPELLA"
    DOLBY_ATMOS = "DOLBY ATMOS"
    DOLBY_ATMOS_MIX = "DOLBY ATMOS MIX"
    DOLBY_ATMOS_STEMS = "DOLBY ATMOS STEMS"
    REALITY_AUDIO_MIX = "360RA MIX"
    REMIX = "REMIX"
    SLOWED = "SLOWED"
    REVERB = "REVERB"
    EIGHT_D_AUDIO = "8D AUDIO"
    BASS_BOOSTED = "BASS BOOSTED"
    NIGHTCORE = "NIGHTCORE"


@dataclass(frozen=True, slots=True)
class ThumbnailSpec:
    """Inputs for one v2 thumbnail."""

    cover: Path
    title: str
    label: ThumbnailLabel
    width: int = 1920

    def __post_init__(self) -> None:
        """Validate the specification."""
        if not self.title.strip():
            msg = "title must not be empty"
            raise ValueError(msg)
        if self.width <= 0 or self.width % 16 != 0:
            msg = "width must be a positive multiple of 16"
            raise ValueError(msg)

    @property
    def height(self) -> int:
        """Return the 16:9 height for the configured width."""
        return self.width * 9 // 16
