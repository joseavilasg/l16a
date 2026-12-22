"""Audio download contract."""

from dataclasses import dataclass
from pathlib import Path
from typing import Protocol


@dataclass(frozen=True, slots=True)
class DownloadRequest:
    """One source file to fetch from a provider."""

    provider: str
    track_id: str
    output_dir: Path
    name: str


@dataclass(frozen=True, slots=True)
class DownloadResult:
    """Path written by a download."""

    path: Path


class AudioDownloader(Protocol):
    """Download one provider track into a directory with a fixed name."""

    def download(self, request: DownloadRequest) -> DownloadResult:
        """Fetch `request` and return the written path."""
        ...
