"""Persistence contract for 360RA profiles of an audiost project."""

from collections.abc import Sequence
from typing import Protocol

from l16a.domain.sony360ra import Sony360RAProfile


class Sony360RAProfilesPort(Protocol):
    """Load and save the 360RA profiles of one audiost project."""

    def load(self, audiost_project: str) -> tuple[Sony360RAProfile, ...]:
        """Return the profiles configured for `audiost_project`."""
        ...

    def save(
        self,
        audiost_project: str,
        profiles: Sequence[Sony360RAProfile],
    ) -> tuple[Sony360RAProfile, ...]:
        """Persist `profiles` for `audiost_project` and return the saved profiles."""
        ...
