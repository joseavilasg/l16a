"""Database-backed review catalog that syncs metadata discovered by audiost scans."""

from __future__ import annotations

import base64
from pathlib import Path
from typing import cast

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from l16a.domain.review import (
    ReviewArtifact,
    ReviewCatalog,
    ReviewFile,
    ReviewFileArea,
)
from l16a.infra.audiost_review import AudiostReviewCatalog
from l16a.infra.database import AudiostProjectRow, MediaFileRow, utcnow


class SqlAlchemyMediaCatalog:
    """Sync audiost input and output metadata into SQLite and serve readers from it."""

    def __init__(
        self,
        scanner: AudiostReviewCatalog,
        session_factory: sessionmaker[Session],
    ) -> None:
        """Store the filesystem scanner and the database session factory."""
        self._scanner = scanner
        self._session_factory = session_factory

    def catalog(self, audiost_project: str) -> ReviewCatalog:
        """Refresh the metadata index for `audiost_project` and return its catalog."""
        found = self._scanner.catalog(audiost_project)
        self._sync(audiost_project, found)
        return self._load(audiost_project)

    def resolve_file(self, file_id: str) -> Path:
        """Resolve a sequential media file id from the indexed metadata."""
        try:
            media_id = int(file_id)
        except ValueError:
            return self._scanner.resolve_file(file_id)
        with self._session_factory() as session:
            row = session.get(MediaFileRow, media_id)
        if row is None:
            return self._scanner.resolve_file(file_id)
        path = Path(row.path)
        if not path.is_file():
            msg = f"audio file not found: {path.name}"
            raise FileNotFoundError(msg)
        return path

    def _sync(self, audiost_project: str, found: ReviewCatalog) -> None:
        files = (*found.inputs, *found.outputs)
        paths = {str(_path_from_id(item.id).resolve()) for item in files}
        with self._session_factory() as session, session.begin():
            project = session.scalar(
                select(AudiostProjectRow).where(AudiostProjectRow.name == audiost_project)
            )
            if project is None:
                project = AudiostProjectRow(name=audiost_project)
                session.add(project)
                session.flush()
            existing = {
                row.path: row
                for row in session.scalars(
                    select(MediaFileRow).where(MediaFileRow.audiost_project_id == project.id)
                ).all()
            }
            now = utcnow()
            for path, row in existing.items():
                if path not in paths and row.missing_at is None:
                    row.missing_at = now
                    row.updated_at = now
            for item in files:
                item_path = str(_path_from_id(item.id).resolve())
                row = existing.get(item_path)
                if row is None:
                    row = MediaFileRow(
                        audiost_project_id=project.id,
                        path=item_path,
                        created_at=now,
                        updated_at=now,
                    )
                    session.add(row)
                row.missing_at = None
                row.name = item.name
                row.relative_path = item.relative_path
                row.path = item_path
                row.area = item.area.value
                row.size_bytes = item.size_bytes
                row.channels = item.channels
                row.artifact = _artifact_to_dict(item.artifact)
                row.updated_at = now

    def _load(self, audiost_project: str) -> ReviewCatalog:
        with self._session_factory() as session:
            rows = session.scalars(
                select(MediaFileRow)
                .join(AudiostProjectRow)
                .where(
                    AudiostProjectRow.name == audiost_project,
                    MediaFileRow.missing_at.is_(None),
                )
                .order_by(MediaFileRow.id)
            ).all()
        inputs: list[ReviewFile] = []
        outputs: list[ReviewFile] = []
        for row in rows:
            file = _file_from_row(row)
            if file.area is ReviewFileArea.INPUT:
                inputs.append(file)
            else:
                outputs.append(file)
        return ReviewCatalog(
            audiost_project=audiost_project,
            inputs=tuple(inputs),
            outputs=tuple(outputs),
        )


def _path_from_id(file_id: str) -> Path:
    padded = file_id + "=" * (-len(file_id) % 4)
    return Path(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))


def _artifact_to_dict(artifact: ReviewArtifact | None) -> dict[str, object] | None:
    if artifact is None:
        return None
    return {
        "stage": artifact.stage,
        "op": artifact.op,
        "source": artifact.source,
        "channels": list(artifact.channels),
        "channel_count": artifact.channel_count,
        "model": artifact.model,
        "recipe": artifact.recipe,
    }


def _artifact_from_dict(raw: object) -> ReviewArtifact | None:
    if not isinstance(raw, dict):
        return None
    data = cast(dict[str, object], raw)
    channels_raw = data.get("channels")
    channels: tuple[str, ...] = ()
    if isinstance(channels_raw, list):
        channels = tuple(item for item in cast(list[object], channels_raw) if isinstance(item, str))
    recipe_raw = data.get("recipe")
    recipe = cast(dict[str, object], recipe_raw) if isinstance(recipe_raw, dict) else None
    return ReviewArtifact(
        stage=_optional_str(data.get("stage")),
        op=_optional_str(data.get("op")),
        source=_optional_str(data.get("source")),
        channels=channels,
        channel_count=_optional_int(data.get("channel_count")),
        model=_optional_str(data.get("model")),
        recipe=recipe,
    )


def _optional_str(value: object) -> str | None:
    return value if isinstance(value, str) else None


def _optional_int(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _file_from_row(row: MediaFileRow) -> ReviewFile:
    return ReviewFile(
        id=str(row.id),
        name=row.name,
        relative_path=row.relative_path,
        area=ReviewFileArea(row.area),
        size_bytes=row.size_bytes,
        channels=row.channels,
        artifact=_artifact_from_dict(row.artifact),
    )
