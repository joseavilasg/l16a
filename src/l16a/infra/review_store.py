"""JSON-backed review state stored under `in/<album>/review.json`."""

from __future__ import annotations

import json
import os
import tempfile
import threading
from pathlib import Path
from typing import cast

from l16a.domain.review import (
    REVIEW_STATE_VERSION,
    ReviewComment,
    ReviewState,
    ReviewVariantState,
    ReviewWorkspace,
    ReviewWorkspaceRow,
)

REVIEW_FILE_NAME = "review.json"


class JsonReviewStore:
    """Read and write one review JSON file per album under the output root."""

    def __init__(self, albums_root: Path) -> None:
        """Store the root of the album input folders."""
        self._albums_root = albums_root.resolve()
        self._lock = threading.Lock()

    def load(self, album_slug: str) -> ReviewState:
        """Return the stored review state, or an empty one when absent."""
        path = self._path(album_slug)
        if not path.is_file():
            return ReviewState()
        try:
            raw = cast(object, json.loads(path.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError) as error:
            msg = f"invalid review file: {path.name}"
            raise ValueError(msg) from error
        return _parse_state(raw)

    def save(self, album_slug: str, state: ReviewState) -> None:
        """Persist `state` for `album_slug` atomically."""
        with self._lock:
            path = self._path(album_slug)
            path.parent.mkdir(parents=True, exist_ok=True)
            payload = _serialize_state(state)
            text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
            descriptor, temporary = tempfile.mkstemp(
                dir=path.parent,
                prefix=".review-",
                suffix=".tmp",
            )
            temporary_path = Path(temporary)
            try:
                with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
                    handle.write(text)
                temporary_path.replace(path)
            except OSError:
                temporary_path.unlink(missing_ok=True)
                raise

    def _path(self, album_slug: str) -> Path:
        _validate_album_slug(album_slug)
        return self._albums_root / album_slug / REVIEW_FILE_NAME


def _validate_album_slug(album_slug: str) -> None:
    if (
        not album_slug
        or album_slug in {".", ".."}
        or album_slug != album_slug.strip()
        or any(separator in album_slug for separator in ("/", "\\"))
    ):
        msg = f"invalid album slug: {album_slug!r}"
        raise ValueError(msg)


def _serialize_state(state: ReviewState) -> dict[str, object]:
    tracks: dict[str, object] = {}
    for project, variants in state.tracks.items():
        variant_map: dict[str, object] = {}
        for variant, variant_state in variants.items():
            variant_map[variant] = {
                "comments": [
                    {
                        "id": comment.id,
                        "text": comment.text,
                        "time_seconds": comment.time_seconds,
                        "track": comment.track,
                    }
                    for comment in variant_state.comments
                ],
                "workspaces": [
                    {
                        "id": workspace.id,
                        "name": workspace.name,
                        "rows": [
                            {
                                "balance": row.balance,
                                "file_id": row.file_id,
                                "gain": row.gain,
                                "mute": row.mute,
                                "solo": row.solo,
                            }
                            for row in workspace.rows
                        ],
                    }
                    for workspace in variant_state.workspaces
                ],
            }
        tracks[project] = {"variants": variant_map}
    return {"tracks": tracks, "version": state.version}


def _require_object(value: object, message: str) -> dict[str, object]:
    if not isinstance(value, dict):
        raise TypeError(message)
    return cast(dict[str, object], value)


def _parse_state(raw: object) -> ReviewState:
    data = _require_object(raw, "review file must contain an object")
    version = data.get("version")
    if isinstance(version, bool) or not isinstance(version, int) or version != REVIEW_STATE_VERSION:
        msg = "unsupported review file version"
        raise ValueError(msg)
    tracks_raw = _require_object(data.get("tracks"), "review file tracks must be an object")
    tracks: dict[str, dict[str, ReviewVariantState]] = {}
    for project, track_raw in tracks_raw.items():
        tracks[project] = _parse_track(track_raw)
    return ReviewState(version=version, tracks=tracks)


def _parse_track(raw: object) -> dict[str, ReviewVariantState]:
    data = _require_object(raw, "invalid review track entry")
    variants_raw = _require_object(
        data.get("variants"),
        "review track variants must be an object",
    )
    variants: dict[str, ReviewVariantState] = {}
    for variant, variant_raw in variants_raw.items():
        variants[variant] = _parse_variant(variant_raw)
    return variants


def _parse_variant(raw: object) -> ReviewVariantState:
    data = _require_object(raw, "invalid review variant entry")
    comments_raw = data.get("comments")
    if not isinstance(comments_raw, list):
        msg = "review variant comments must be a list"
        raise TypeError(msg)
    comments = tuple(_parse_comment(item) for item in cast(list[object], comments_raw))
    workspaces_raw = data.get("workspaces", [])
    if not isinstance(workspaces_raw, list):
        msg = "review variant workspaces must be a list"
        raise TypeError(msg)
    workspaces = tuple(_parse_workspace(item) for item in cast(list[object], workspaces_raw))
    return ReviewVariantState(comments=comments, workspaces=workspaces)


def _parse_workspace(raw: object) -> ReviewWorkspace:
    data = _require_object(raw, "review workspace must be an object")
    workspace_id = data.get("id")
    name = data.get("name")
    rows_raw = data.get("rows")
    if not isinstance(workspace_id, str) or not workspace_id:
        msg = "review workspace id must be a non-empty string"
        raise ValueError(msg)
    if not isinstance(name, str) or not name.strip():
        msg = "review workspace name must be a non-empty string"
        raise ValueError(msg)
    if not isinstance(rows_raw, list):
        msg = "review workspace rows must be a list"
        raise TypeError(msg)
    rows = tuple(_parse_workspace_row(item) for item in cast(list[object], rows_raw))
    return ReviewWorkspace(id=workspace_id, name=name, rows=rows)


def _parse_workspace_row(raw: object) -> ReviewWorkspaceRow:
    data = _require_object(raw, "review workspace row must be an object")
    file_id = data.get("file_id")
    mute = data.get("mute", False)
    solo = data.get("solo", False)
    gain = data.get("gain", 0.0)
    balance = data.get("balance", 0.0)
    if not isinstance(file_id, str) or not file_id:
        msg = "review workspace row file_id must be a non-empty string"
        raise ValueError(msg)
    if not isinstance(mute, bool) or not isinstance(solo, bool):
        msg = "review workspace row mute and solo must be booleans"
        raise TypeError(msg)
    if isinstance(gain, bool) or not isinstance(gain, (int, float)):
        msg = "review workspace row gain must be a number"
        raise TypeError(msg)
    if isinstance(balance, bool) or not isinstance(balance, (int, float)):
        msg = "review workspace row balance must be a number"
        raise TypeError(msg)
    return ReviewWorkspaceRow(
        file_id=file_id,
        mute=mute,
        solo=solo,
        gain=float(gain),
        balance=float(balance),
    )


def _parse_comment(raw: object) -> ReviewComment:
    data = _require_object(raw, "review comment must be an object")
    comment_id = data.get("id")
    text = data.get("text")
    time_seconds = data.get("time_seconds")
    track = data.get("track")
    if not isinstance(comment_id, str) or not comment_id:
        msg = "review comment id must be a non-empty string"
        raise ValueError(msg)
    if not isinstance(text, str) or not text:
        msg = "review comment text must be a non-empty string"
        raise ValueError(msg)
    if time_seconds is not None and (
        isinstance(time_seconds, bool) or not isinstance(time_seconds, (int, float))
    ):
        msg = "review comment time_seconds must be a number or null"
        raise TypeError(msg)
    if time_seconds is not None and time_seconds < 0:
        msg = "review comment time_seconds cannot be negative"
        raise ValueError(msg)
    if track is not None and (not isinstance(track, str) or not track.strip()):
        msg = "review comment track must be a non-empty string or null"
        raise ValueError(msg)
    return ReviewComment(
        id=comment_id,
        text=text,
        time_seconds=None if time_seconds is None else float(time_seconds),
        track=track if isinstance(track, str) else None,
    )
