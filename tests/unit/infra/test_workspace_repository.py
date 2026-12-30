"""Tests for the SQLite workspace repository and legacy YAML import."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from l16a.domain.thumbnail import ThumbnailLabel
from l16a.domain.workspace import (
    Track,
    TrackSource,
    TrackSources,
    TrackVersion,
    Workspace,
)
from l16a.infra.database import create_session_factory
from l16a.infra.workspace_repository import (
    SqlAlchemyWorkspaceRepository,
    YamlWorkspaceImporter,
)
from l16a.infra.yaml_manifest import YamlManifestLoader


def _repository(tmp_path: Path) -> tuple[SqlAlchemyWorkspaceRepository, Path]:
    root = tmp_path / "in"
    repository = SqlAlchemyWorkspaceRepository(
        create_session_factory(tmp_path / "l16a.db"),
        root,
    )
    return repository, root


def _workspace(root: Path, slug: str = "demo") -> Workspace:
    folder = root / slug
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "cover.png").write_bytes(b"image")
    (folder / "vocals.wav").write_bytes(b"audio")
    return Workspace(
        name="Demo",
        tracks=(
            Track(
                number=1,
                title="Demo",
                artist="Artist",
                album="Demo",
                year=2026,
                cover=folder / "cover.png",
                explicit=True,
                isrc="USRC12345678",
                audiost_project="01. Artist - Demo",
                sources=TrackSources(
                    studio=TrackSource(provider="tidal", id="1"),
                    sony_360ra=TrackSource(provider="amazon", id="B0"),
                ),
                versions=(
                    TrackVersion(
                        label=ThumbnailLabel.VOCALS_ONLY,
                        audio=folder / "vocals.wav",
                    ),
                ),
            ),
        ),
    )


def test_repository_round_trips_workspace_metadata(tmp_path: Path) -> None:
    """Workspace, track, sources, versions and paths survive a save and load."""
    repository, root = _repository(tmp_path)
    workspace = _workspace(root)
    repository.create("demo", "Demo")
    repository.save("demo", workspace)

    assert repository.exists("demo")
    assert repository.list_workspaces()[0].slug == "demo"
    loaded = repository.load("demo")
    assert loaded.name == workspace.name
    assert len(loaded.tracks) == 1
    track = loaded.tracks[0]
    assert track.audiost_project == "01. Artist - Demo"
    assert track.explicit is True
    assert track.isrc == "USRC12345678"
    assert track.sources.studio == TrackSource(provider="tidal", id="1")
    assert track.sources.sony_360ra == TrackSource(provider="amazon", id="B0")
    assert [version.label for version in track.versions] == [ThumbnailLabel.VOCALS_ONLY]
    assert track.cover.resolve() == (root / "demo" / "cover.png").resolve()
    assert track.versions[0].audio.resolve() == (root / "demo" / "vocals.wav").resolve()


def test_repository_preserves_track_ids_and_removes_missing_tracks(tmp_path: Path) -> None:
    """Saving updates existing track rows in place and deletes removed tracks."""
    repository, root = _repository(tmp_path)
    workspace = _workspace(root)
    repository.create("demo", "Demo")
    repository.save("demo", workspace)
    first_row = _track_rows(tmp_path)
    assert len(first_row) == 1
    updated = Workspace(
        name="Renamed",
        tracks=(
            Track(
                number=1,
                title="Updated",
                artist="Artist",
                album="Demo",
                year=2026,
                cover=workspace.tracks[0].cover,
            ),
        ),
    )
    repository.save("demo", updated)
    loaded = repository.load("demo")
    assert loaded.name == "Renamed"
    assert loaded.tracks[0].title == "Updated"
    assert loaded.tracks[0].sources.is_empty()
    assert loaded.tracks[0].versions == ()
    assert [row[0] for row in _track_rows(tmp_path)] == [first_row[0][0]]


def test_repository_rejects_duplicates_and_missing_workspaces(tmp_path: Path) -> None:
    """Creating an existing slug fails and loading a missing one raises."""
    repository, root = _repository(tmp_path)
    repository.create("demo", "Demo")
    with pytest.raises(FileExistsError, match="already exists"):
        repository.create("demo", "Other")
    with pytest.raises(FileNotFoundError, match="workspace not found"):
        repository.load("missing")
    with pytest.raises(ValueError, match="invalid workspace slug"):
        repository.exists("../escape")
    assert (root / "demo").is_dir()


def test_repository_rejects_sharing_audiost_project_between_tracks(tmp_path: Path) -> None:
    """One audiost project cannot be attached to more than one track."""
    repository, root = _repository(tmp_path)
    first = _workspace(root, "first")
    repository.create("first", "First")
    repository.create("second", "Second")
    first_track = first.tracks[0]
    repository.save("first", first)
    shared_track = Track(
        number=2,
        title="Other",
        artist="Artist",
        album="Demo",
        year=2026,
        cover=first_track.cover,
        audiost_project=first_track.audiost_project,
    )
    with pytest.raises(ValueError, match="invalid workspace metadata"):
        repository.save("second", Workspace(name="Second", tracks=(shared_track,)))


def test_repository_reports_missing_media_files(tmp_path: Path) -> None:
    """Loading validates that covers and audio files exist on disk."""
    repository, root = _repository(tmp_path)
    workspace = _workspace(root)
    repository.create("demo", "Demo")
    repository.save("demo", workspace)
    (root / "demo" / "cover.png").unlink()
    with pytest.raises(ValueError, match="cover file not found"):
        repository.load("demo")
    (root / "demo" / "cover.png").write_bytes(b"image")
    (root / "demo" / "vocals.wav").unlink()
    with pytest.raises(ValueError, match="audio file not found"):
        repository.load("demo")


def test_legacy_yaml_import_is_one_time_and_ignores_invalid_files(tmp_path: Path) -> None:
    """Existing workspace.yaml files seed the database once without overwriting it."""
    repository, root = _repository(tmp_path)
    folder = root / "legacy"
    folder.mkdir(parents=True)
    (folder / "cover.png").write_bytes(b"image")
    (folder / "workspace.yaml").write_text(
        "name: Legacy\n"
        "tracks:\n"
        "  - number: 1\n"
        "    title: Song\n"
        "    artist: Artist\n"
        "    album: Album\n"
        "    year: 2026\n"
        "    cover: cover.png\n",
        encoding="utf-8",
    )
    invalid = root / "invalid"
    invalid.mkdir(parents=True)
    (invalid / "workspace.yaml").write_text("name: [", encoding="utf-8")
    importer = YamlWorkspaceImporter(repository, YamlManifestLoader(), root)
    assert importer.import_legacy() == 1
    assert importer.import_legacy() == 0
    assert repository.exists("legacy")
    assert repository.exists("invalid") is False
    assert repository.load("legacy").tracks[0].cover.is_file()


def _track_rows(tmp_path: Path) -> list[tuple[int, int]]:
    with sqlite3.connect(tmp_path / "l16a.db") as connection:
        return list(connection.execute("SELECT id, number FROM tracks ORDER BY number"))
