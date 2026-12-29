"""Read review audio files from the audiost project folders."""

from __future__ import annotations

import base64
import json
import wave
from pathlib import Path
from typing import Final, cast

from l16a.domain.review import (
    ReviewArtifact,
    ReviewCatalog,
    ReviewFile,
    ReviewFileArea,
)

AUDIO_SUFFIXES: Final = frozenset({".wav", ".flac", ".mp3", ".m4a", ".mp4", ".mhas"})
OUTPUT_POSTPROCESSED: Final = "postprocessed"
OUTPUT_INFERENCE_NAMES: Final = frozenset({"inference", "inferences"})
MANIFEST_NAME: Final = "artifacts.json"


class AudiostReviewCatalog:
    """Scan audiost input and output folders for reviewable audio files."""

    def __init__(
        self,
        input_root: Path,
        output_root: Path,
    ) -> None:
        """Store the configured input and output roots."""
        self._input_root = input_root.resolve()
        self._output_root = output_root.resolve()

    def catalog(self, audiost_project: str) -> ReviewCatalog:
        """Return every audio file in the input and output folders of `audiost_project`."""
        _validate_audiost_project_name(audiost_project)
        input_project = self._input_root / audiost_project
        output_project = self._output_root / audiost_project
        if not input_project.is_dir() and not output_project.is_dir():
            msg = f"audiost project not found: {audiost_project}"
            raise FileNotFoundError(msg)
        input_artifacts = _load_artifacts(input_project)
        output_artifacts = _load_artifacts(output_project)
        inputs = (
            tuple(_scan_input_files(input_project, input_artifacts))
            if input_project.is_dir()
            else ()
        )
        outputs = (
            tuple(_scan_output_files(output_project, output_artifacts))
            if output_project.is_dir()
            else ()
        )
        return ReviewCatalog(audiost_project=audiost_project, inputs=inputs, outputs=outputs)

    def resolve_file(self, file_id: str) -> Path:
        """Resolve a catalog file id to one of the configured audio roots."""
        path = _decode_file_id(file_id).resolve()
        roots = (self._input_root, self._output_root)
        if not any(path.is_relative_to(root) for root in roots):
            msg = "file id points outside the audiost roots"
            raise ValueError(msg)
        if not path.is_file():
            msg = f"audio file not found: {path.name}"
            raise FileNotFoundError(msg)
        return path


def _validate_audiost_project_name(audiost_project: str) -> None:
    if (
        not audiost_project
        or audiost_project in {".", ".."}
        or Path(audiost_project).name != audiost_project
    ):
        msg = f"invalid audiost project name: {audiost_project!r}"
        raise ValueError(msg)


def _scan_input_files(
    project_root: Path,
    artifacts: dict[str, ReviewArtifact],
) -> list[ReviewFile]:
    files: list[ReviewFile] = []
    for path in _audio_paths(project_root):
        relative = path.relative_to(project_root).as_posix()
        files.append(
            ReviewFile(
                id=_encode_file_id(path),
                name=path.name,
                relative_path=relative,
                area=ReviewFileArea.INPUT,
                size_bytes=path.stat().st_size,
                channels=_wav_channels(path),
                artifact=artifacts.get(relative),
            )
        )
    return files


def _scan_output_files(
    project_root: Path,
    artifacts: dict[str, ReviewArtifact],
) -> list[ReviewFile]:
    files: list[ReviewFile] = []
    for path in _audio_paths(project_root):
        relative = path.relative_to(project_root)
        parts = relative.parts
        area: ReviewFileArea | None = None
        if OUTPUT_POSTPROCESSED in parts:
            area = ReviewFileArea.POSTPROCESSED
        elif any(part in OUTPUT_INFERENCE_NAMES for part in parts):
            area = ReviewFileArea.INFERENCE
        if area is None:
            continue
        relative_text = relative.as_posix()
        files.append(
            ReviewFile(
                id=_encode_file_id(path),
                name=path.name,
                relative_path=relative_text,
                area=area,
                size_bytes=path.stat().st_size,
                channels=_wav_channels(path),
                artifact=artifacts.get(relative_text),
            )
        )
    return files


def _load_artifacts(root: Path) -> dict[str, ReviewArtifact]:
    path = root / MANIFEST_NAME
    if not path.is_file():
        return {}
    try:
        raw = cast(object, json.loads(path.read_text(encoding="utf-8")))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    entries = cast(dict[str, object], raw).get("artifacts")
    if not isinstance(entries, list):
        return {}
    artifacts: dict[str, ReviewArtifact] = {}
    for item in cast(list[object], entries):
        if not isinstance(item, dict):
            continue
        entry = cast(dict[str, object], item)
        relative = entry.get("path")
        if not isinstance(relative, str):
            continue
        artifacts[relative] = _artifact_from_entry(entry)
    return artifacts


def _artifact_from_entry(entry: dict[str, object]) -> ReviewArtifact:
    channels_value = entry.get("channels")
    channels: tuple[str, ...] = ()
    if isinstance(channels_value, list):
        channels = tuple(
            item for item in cast(list[object], channels_value) if isinstance(item, str)
        )
    channel_count = entry.get("channel_count")
    recipe_value = entry.get("recipe")
    recipe = cast(dict[str, object], recipe_value) if isinstance(recipe_value, dict) else None
    return ReviewArtifact(
        stage=_optional_str(entry.get("stage")),
        op=_optional_str(entry.get("op")),
        source=_optional_str(entry.get("source")),
        channels=channels,
        channel_count=channel_count if isinstance(channel_count, int) else None,
        model=_optional_str(entry.get("model")),
        recipe=recipe,
    )


def _optional_str(value: object) -> str | None:
    return value if isinstance(value, str) else None


def _audio_paths(root: Path) -> list[Path]:
    paths = [
        path for path in root.rglob("*") if path.is_file() and path.suffix.lower() in AUDIO_SUFFIXES
    ]
    return sorted(paths, key=lambda item: item.relative_to(root).as_posix().lower())


def _encode_file_id(path: Path) -> str:
    raw = str(path.resolve()).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _decode_file_id(file_id: str) -> Path:
    try:
        padded = file_id + "=" * (-len(file_id) % 4)
        raw = base64.urlsafe_b64decode(padded.encode("ascii"))
        return Path(raw.decode("utf-8"))
    except ValueError as error:
        msg = "invalid file id"
        raise ValueError(msg) from error


def _wav_channels(path: Path) -> int | None:
    if path.suffix.lower() != ".wav":
        return None
    try:
        with wave.open(str(path), "rb") as handle:
            return handle.getnchannels()
    except (EOFError, OSError, wave.Error):
        return None
