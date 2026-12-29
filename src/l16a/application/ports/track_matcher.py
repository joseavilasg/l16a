"""Catalog matching contract."""

from typing import Protocol

from l16a.domain.match import MatchReport
from l16a.domain.workspace import Workspace


class TrackMatcher(Protocol):
    """Resolve the studio, Atmos and 360RA provider ids of a workspace."""

    def match(self, workspace: Workspace, providers: tuple[str, ...]) -> MatchReport:
        """Return the match report for every track of `workspace`."""
        ...
