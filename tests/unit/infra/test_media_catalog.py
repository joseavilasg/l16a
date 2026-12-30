"""Tests for the database-backed media catalog."""

from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest
from sqlalchemy import select

from l16a.infra.audiost_review import AudiostReviewCatalog
from l16a.infra.database import AudiostProjectRow, MediaFileRow, create_session_factory
from l16a.infra.media_catalog import SqlAlchemyMediaCatalog


def _tree(tmp_path: Path) -> tuple[Path, Path]:
    input_root = tmp_path / "input"
    output_root = tmp_path / "output"
    project_input = input_root / "project"
    project_input.mkdir(parents=True)
    (project_input / "studio.wav").write_bytes(b"RIFF-input")
    output = output_root / "project" / "Model" / "studio" / "postprocessed"
    output.mkdir(parents=True)
    (output / "instrumental.wav").write_bytes(b"RIFF-output")
    (output_root / "project" / "artifacts.json").write_text(
        json.dumps(
            {
                "artifacts": [
                    {
                        "path": "Model/studio/postprocessed/instrumental.wav",
                        "stage": "studio",
                        "op": "inference",
                        "model": "Model",
                        "channels": ["L", "R"],
                        "channel_count": 2,
                        "recipe": {"op": "mix", "stem": "instrumental"},
                    }
                ]
            }
        ),
        encoding="utf-8",
    )
    return input_root, output_root


def test_media_catalog_syncs_absolute_metadata_rows(tmp_path: Path) -> None:
    """The catalog stores metadata in SQLite with absolute paths and serves it back."""
    input_root, output_root = _tree(tmp_path)
    factory = create_session_factory(tmp_path / "l16a.db")
    scanner = AudiostReviewCatalog(input_root, output_root)
    catalog = SqlAlchemyMediaCatalog(scanner, factory)

    found = catalog.catalog("project")
    assert len(found.inputs) == 1
    assert len(found.outputs) == 1
    assert found.outputs[0].artifact is not None
    assert found.outputs[0].artifact.recipe == {"op": "mix", "stem": "instrumental"}
    resolved = catalog.resolve_file(found.inputs[0].id)
    assert resolved == (input_root / "project" / "studio.wav").resolve()

    with factory() as session:
        rows = session.scalars(select(MediaFileRow).order_by(MediaFileRow.id)).all()
        project = session.scalar(
            select(AudiostProjectRow).where(AudiostProjectRow.name == "project")
        )
    assert project is not None
    assert {row.area for row in rows} == {"input", "postprocessed"}
    assert all(Path(row.path).is_absolute() for row in rows)
    assert all(Path(row.path).is_file() for row in rows)
    assert {row.audiost_project_id for row in rows} == {project.id}


def test_media_catalog_preserves_missing_rows_and_validates_file_ids(tmp_path: Path) -> None:
    """Missing files are flagged without deleting catalog rows or changing ids."""
    input_root, output_root = _tree(tmp_path)
    factory = create_session_factory(tmp_path / "l16a.db")
    catalog = SqlAlchemyMediaCatalog(AudiostReviewCatalog(input_root, output_root), factory)
    initial = catalog.catalog("project")
    output_id = initial.outputs[0].id
    output_path = (
        output_root / "project" / "Model" / "studio" / "postprocessed" / "instrumental.wav"
    )
    output_path.unlink()
    found = catalog.catalog("project")
    assert found.outputs == ()
    with factory() as session:
        rows = session.scalars(select(MediaFileRow).order_by(MediaFileRow.id)).all()
        assert len(rows) == 2
        missing = next(row for row in rows if str(row.id) == output_id)
        assert missing.missing_at is not None
    output_path.write_bytes(b"RIFF-returned")
    restored = catalog.catalog("project")
    assert restored.outputs[0].id == output_id
    with factory() as session:
        row = session.get(MediaFileRow, int(output_id))
        assert row is not None
        assert row.missing_at is None
    outside = base64.urlsafe_b64encode(b"C:/outside.wav").decode("ascii").rstrip("=")
    with pytest.raises(ValueError, match="outside"):
        catalog.resolve_file(outside)
    (input_root / "project" / "studio.wav").unlink()
    with pytest.raises(FileNotFoundError, match="audio file not found"):
        catalog.resolve_file(initial.inputs[0].id)
