"""Review catalog access contract."""

from pathlib import Path
from typing import Protocol

from l16a.domain.review import ReviewCatalog


class ReviewCatalogPort(Protocol):
    """Expose the audio files available to the review screen."""

    def catalog(self, audiost_project: str) -> ReviewCatalog:
        """Return the input and output audio files of `audiost_project`."""
        ...

    def resolve_file(self, file_id: str) -> Path:
        """Return the audio file represented by `file_id`."""
        ...
