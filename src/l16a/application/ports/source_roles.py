"""Source role ordering port."""

from __future__ import annotations

from typing import Protocol


class SourceRoleOrderPort(Protocol):
    """Read the configured display order of source roles."""

    def sort_order(self) -> dict[str, int]:
        """Return source role keys mapped to their sort order."""
        ...
