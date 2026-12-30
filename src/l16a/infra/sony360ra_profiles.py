"""Read and write 360ra.toml profiles from audiost input projects."""

from __future__ import annotations

import json
import os
import tempfile
import tomllib
from collections.abc import Sequence
from pathlib import Path
from typing import cast

from l16a.domain.sony360ra import Sony360RAProfile

PROFILES_FILENAME = "360ra.toml"


class AudiostSony360RAProfiles:
    """Store 360RA profiles in audiost/input/<project>/360ra.toml."""

    def __init__(self, input_root: Path) -> None:
        """Store the configured audiost input root."""
        self._input_root = input_root.resolve()

    def load(self, audiost_project: str) -> tuple[Sony360RAProfile, ...]:
        """Read the profiles of `audiost_project`, returning an empty tuple when absent."""
        config_path = self._config_path(audiost_project)
        if not config_path.is_file():
            return ()
        try:
            raw = tomllib.loads(config_path.read_text(encoding="utf-8"))
        except (OSError, tomllib.TOMLDecodeError) as error:
            msg = f"invalid 360RA profiles config {config_path.name}: {error}"
            raise ValueError(msg) from error
        entries = raw.get("profiles")
        if not isinstance(entries, list):
            msg = f"360RA profiles config {config_path.name} must define [[profiles]] entries"
            raise TypeError(msg)
        profiles: list[Sony360RAProfile] = []
        seen: set[str] = set()
        for item in cast(list[object], entries):
            profile = _profile_from_table(item)
            if profile.name in seen:
                msg = f"360RA profiles config repeats profile {profile.name!r}"
                raise ValueError(msg)
            seen.add(profile.name)
            profiles.append(profile)
        return tuple(profiles)

    def save(
        self,
        audiost_project: str,
        profiles: Sequence[Sony360RAProfile],
    ) -> tuple[Sony360RAProfile, ...]:
        """Write `profiles` atomically and return them."""
        config_path = self._config_path(audiost_project)
        if not config_path.parent.is_dir():
            msg = f"audiost project not found: {audiost_project}"
            raise FileNotFoundError(msg)
        seen: set[str] = set()
        for profile in profiles:
            if profile.name in seen:
                msg = f"360RA profiles repeat profile {profile.name!r}"
                raise ValueError(msg)
            seen.add(profile.name)
        if not profiles:
            msg = "at least one 360RA profile is required"
            raise ValueError(msg)
        text = _profiles_to_toml(profiles)
        descriptor, temporary = tempfile.mkstemp(
            dir=config_path.parent,
            prefix=".360ra-",
            suffix=".tmp",
        )
        temporary_path = Path(temporary)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(text)
            temporary_path.replace(config_path)
        except OSError:
            temporary_path.unlink(missing_ok=True)
            raise
        return tuple(profiles)

    def _config_path(self, audiost_project: str) -> Path:
        if (
            not audiost_project
            or audiost_project in {".", ".."}
            or Path(audiost_project).name != audiost_project
        ):
            msg = f"invalid audiost project name: {audiost_project!r}"
            raise ValueError(msg)
        project_dir = (self._input_root / audiost_project).resolve()
        if not project_dir.is_relative_to(self._input_root):
            msg = f"audiost project points outside the input root: {audiost_project!r}"
            raise ValueError(msg)
        return project_dir / PROFILES_FILENAME


def _profile_from_table(item: object) -> Sony360RAProfile:
    if not isinstance(item, dict):
        msg = "360RA profiles config has a non-table [[profiles]] entry"
        raise TypeError(msg)
    table = cast(dict[str, object], item)
    name = table.get("name")
    primary = table.get("primary")
    if not isinstance(name, str):
        msg = "360RA profiles config has a profile without a name"
        raise TypeError(msg)
    if not isinstance(primary, list):
        msg = f"360RA profile {name!r} must define a list of primary pairs"
        raise TypeError(msg)
    primary_items = cast(list[object], primary)
    if not all(isinstance(pair, str) for pair in primary_items):
        msg = f"360RA profile {name!r} must define a list of primary pairs"
        raise ValueError(msg)
    primary_pairs = tuple(cast(str, pair) for pair in primary_items)
    raw_rest = table.get("rest")
    if raw_rest is None:
        return Sony360RAProfile.from_primary(name, primary_pairs)
    if not isinstance(raw_rest, list):
        msg = f"360RA profile {name!r} must define a list of rest pairs"
        raise TypeError(msg)
    rest_items = cast(list[object], raw_rest)
    if not all(isinstance(pair, str) for pair in rest_items):
        msg = f"360RA profile {name!r} must define a list of rest pairs"
        raise ValueError(msg)
    return Sony360RAProfile(
        name=name,
        primary=primary_pairs,
        rest=tuple(cast(str, pair) for pair in rest_items),
    )


def _profiles_to_toml(profiles: Sequence[Sony360RAProfile]) -> str:
    lines: list[str] = []
    for profile in profiles:
        if lines:
            lines.append("")
        lines.append("[[profiles]]")
        lines.append(f"name = {json.dumps(profile.name, ensure_ascii=False)}")
        primary = ", ".join(json.dumps(pair) for pair in profile.primary)
        lines.append(f"primary = [{primary}]")
    lines.append("")
    return "\n".join(lines)
