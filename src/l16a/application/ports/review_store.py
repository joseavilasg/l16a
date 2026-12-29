"""Review state persistence contract."""

from typing import Protocol

from l16a.domain.review import ReviewState


class ReviewStorePort(Protocol):
    """Load and save the review state of one workspace."""

    def load(self, workspace_slug: str) -> ReviewState:
        """Return the stored review state, or an empty one when absent."""
        ...

    def save(self, workspace_slug: str, state: ReviewState) -> None:
        """Persist `state` for `workspace_slug` atomically."""
        ...
