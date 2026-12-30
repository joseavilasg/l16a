"""360RA profiles stored in audiost project configuration."""

from __future__ import annotations

import re
from dataclasses import dataclass

SONY360RA_PAIRS: tuple[str, ...] = (
    "1-2",
    "3-4",
    "5-6",
    "7-8",
    "9-10",
    "11-12",
    "13-14",
    "15-16",
    "17-18",
    "19-20",
    "21-22",
    "23-24",
)
_PROFILE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")


@dataclass(frozen=True, slots=True)
class Sony360RAProfile:
    """A 360RA profile split into primary and rest channel pairs."""

    name: str
    primary: tuple[str, ...]
    rest: tuple[str, ...]

    def __post_init__(self) -> None:
        """Validate the profile name and pair partition."""
        if not _PROFILE_NAME.fullmatch(self.name):
            msg = (
                "profile name must start with an ASCII letter or digit and contain "
                "only letters, digits, underscores or hyphens"
            )
            raise ValueError(msg)
        if len(set(self.primary)) != len(self.primary) or len(set(self.rest)) != len(self.rest):
            msg = f"profile {self.name!r} repeats a 360RA pair"
            raise ValueError(msg)
        known = set(SONY360RA_PAIRS)
        primary = set(self.primary)
        rest = set(self.rest)
        for pair in primary | rest:
            if pair not in known:
                msg = f"invalid 360RA pair: {pair}"
                raise ValueError(msg)
        if primary & rest:
            msg = f"profile {self.name!r} repeats a pair in primary and rest"
            raise ValueError(msg)
        if primary | rest != known:
            msg = f"profile {self.name!r} must partition every 360RA pair"
            raise ValueError(msg)
        object.__setattr__(self, "primary", tuple(p for p in SONY360RA_PAIRS if p in primary))
        object.__setattr__(self, "rest", tuple(p for p in SONY360RA_PAIRS if p in rest))

    @classmethod
    def from_primary(cls, name: str, primary: list[str] | tuple[str, ...]) -> Sony360RAProfile:
        """Build a profile whose rest is the complement of `primary`."""
        primary_set = set(primary)
        rest = tuple(pair for pair in SONY360RA_PAIRS if pair not in primary_set)
        return cls(name=name, primary=tuple(primary), rest=rest)
