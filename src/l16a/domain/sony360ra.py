"""Sony 360 Reality Audio source layout."""

from __future__ import annotations

from collections.abc import Sequence

from l16a.domain.profile import Profile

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


class Sony360RAProfileLayout:
    """360RA profiles partition the twelve stereo channel pairs."""

    source = "360ra"
    units: tuple[str, ...] = SONY360RA_PAIRS

    def build(self, name: str, primary: Sequence[str]) -> Profile:
        """Build a 360RA profile whose rest is the complement of `primary`."""
        primary_set = set(primary)
        known = set(self.units)
        for pair in primary_set:
            if pair not in known:
                msg = f"invalid 360RA pair: {pair}"
                raise ValueError(msg)
        rest = tuple(pair for pair in self.units if pair not in primary_set)
        return Profile(name=name, primary=tuple(primary), rest=rest)

    def validate(self, profile: Profile) -> Profile:
        """Validate that a complete profile covers every 360RA pair once."""
        known = set(self.units)
        primary = set(profile.primary)
        rest = set(profile.rest)
        for pair in primary | rest:
            if pair not in known:
                msg = f"invalid 360RA pair: {pair}"
                raise ValueError(msg)
        if primary | rest != known:
            msg = f"profile {profile.name!r} must partition every 360RA pair"
            raise ValueError(msg)
        return Profile(
            name=profile.name,
            primary=tuple(pair for pair in self.units if pair in primary),
            rest=tuple(pair for pair in self.units if pair in rest),
        )
