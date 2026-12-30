"""Generic source profiles and their revision history."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Protocol

_PROFILE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")


@dataclass(frozen=True, slots=True)
class Profile:
    """A named partition of source units into primary and rest groups."""

    name: str
    primary: tuple[str, ...]
    rest: tuple[str, ...]

    def __post_init__(self) -> None:
        """Validate the profile name and the generic partition invariants."""
        if not _PROFILE_NAME.fullmatch(self.name):
            msg = (
                "profile name must start with an ASCII letter or digit and contain "
                "only letters, digits, underscores or hyphens"
            )
            raise ValueError(msg)
        if len(set(self.primary)) != len(self.primary) or len(set(self.rest)) != len(self.rest):
            msg = f"profile {self.name!r} repeats a unit"
            raise ValueError(msg)
        if set(self.primary) & set(self.rest):
            msg = f"profile {self.name!r} repeats a unit in primary and rest"
            raise ValueError(msg)


class ProfileRevisionAction(StrEnum):
    """Operation recorded for a profile revision."""

    CREATE = "create"
    UPDATE = "update"
    DELETE = "delete"
    RESTORE = "restore"


@dataclass(frozen=True, slots=True)
class ProfileEntry:
    """Stored profile identity and its current definition."""

    id: int
    profile: Profile
    deleted_at: datetime | None = None

    @property
    def name(self) -> str:
        """Return the profile name."""
        return self.profile.name

    @property
    def primary(self) -> tuple[str, ...]:
        """Return the primary source units."""
        return self.profile.primary

    @property
    def rest(self) -> tuple[str, ...]:
        """Return the remaining source units."""
        return self.profile.rest


@dataclass(frozen=True, slots=True)
class ProfileRevision:
    """Immutable snapshot of one profile change."""

    profile_id: int
    revision: int
    action: ProfileRevisionAction
    profile: Profile
    created_at: datetime


class ProfileLayout(Protocol):
    """Format-specific unit layout and validation for profiles."""

    source: str
    units: tuple[str, ...]

    def build(self, name: str, primary: Sequence[str]) -> Profile:
        """Build a profile partition over the source units from `primary`."""
        ...

    def validate(self, profile: Profile) -> Profile:
        """Validate and normalize a complete profile against the source units."""
        ...
