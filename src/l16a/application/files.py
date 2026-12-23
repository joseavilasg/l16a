"""Helpers for comparing local folders with remote listings."""

from collections.abc import Mapping, Sequence
from fnmatch import fnmatch
from pathlib import Path


def relative_sizes(root: Path) -> dict[str, int]:
    """Return POSIX relative paths mapped to byte sizes for every file under `root`."""
    if not root.is_dir():
        msg = f"project folder not found: {root}"
        raise FileNotFoundError(msg)
    files = {
        path.relative_to(root).as_posix(): path.stat().st_size
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }
    if not files:
        msg = f"project folder is empty: {root}"
        raise ValueError(msg)
    return files


def filter_included(files: Mapping[str, int], include: Sequence[str]) -> dict[str, int]:
    """Return the entries whose path matches one of the include patterns."""
    if not include:
        return dict(files)
    return {
        name: size
        for name, size in files.items()
        if any(name == pattern or fnmatch(name, pattern) for pattern in include)
    }


def unmatched_remote(
    expected: Mapping[str, int],
    remote: Mapping[str, int],
) -> list[str]:
    """Return the expected paths missing on the remote or with a different size."""
    return [name for name, size in expected.items() if remote.get(name) != size]
