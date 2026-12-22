"""Catalog matching contract."""

from typing import Protocol

from l16a.domain.album import Album
from l16a.domain.match import MatchReport


class TrackMatcher(Protocol):
    """Resolve the studio and Atmos provider ids of an album."""

    def match(self, album: Album, providers: tuple[str, ...]) -> MatchReport:
        """Return the match report for every track of `album`."""
        ...
