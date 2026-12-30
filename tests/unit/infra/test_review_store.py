"""Tests for the SQLite review state store."""

from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from l16a.domain.review import (
    ReviewComment,
    ReviewFormula,
    ReviewLayout,
    ReviewLayoutRow,
    ReviewState,
    ReviewVariantState,
)
from l16a.domain.workspace import Track, Workspace
from l16a.infra.database import (
    AudiostProjectRow,
    MediaFileRow,
    create_session_factory,
)
from l16a.infra.review_store import SqlAlchemyReviewStore
from l16a.infra.workspace_repository import SqlAlchemyWorkspaceRepository


def _store(tmp_path: Path) -> tuple[SqlAlchemyReviewStore, str]:
    factory = create_session_factory(tmp_path / "l16a.db")
    workspaces = SqlAlchemyWorkspaceRepository(factory, tmp_path / "in")
    folder = tmp_path / "in" / "demo"
    folder.mkdir(parents=True)
    (folder / "cover.png").write_bytes(b"image")
    workspaces.create("demo", "Demo")
    workspaces.save(
        "demo",
        Workspace(
            name="Demo",
            tracks=(
                Track(
                    number=1,
                    title="Song",
                    artist="Artist",
                    album="Album",
                    year=2026,
                    cover=folder / "cover.png",
                    audiost_project="01. Artist - Song",
                ),
            ),
        ),
    )
    with factory() as session, session.begin():
        project = session.scalar(
            select(AudiostProjectRow).where(AudiostProjectRow.name == "01. Artist - Song")
        )
        assert project is not None
        for index in (1, 2):
            session.add(
                MediaFileRow(
                    id=index,
                    audiost_project_id=project.id,
                    name=f"file-{index}.wav",
                    relative_path=f"file-{index}.wav",
                    path=str(folder / f"file-{index}.wav"),
                    area="postprocessed",
                    size_bytes=1,
                )
            )
    return SqlAlchemyReviewStore(factory), "demo"


def test_review_store_round_trips_comments_layouts_and_formulas(tmp_path: Path) -> None:
    """Comments, ordered layout rows and formulas round-trip through SQLite."""
    store, slug = _store(tmp_path)
    state = ReviewState(
        tracks={
            "01. Artist - Song": {
                "Instrumental": ReviewVariantState(
                    comments=(
                        ReviewComment(id="c1", time_seconds=12.5, text="Note", media_file_id="1"),
                        ReviewComment(id="c2", time_seconds=None, text="General"),
                    ),
                    layouts=(
                        ReviewLayout(
                            id="layout-1",
                            name="Main",
                            rows=(
                                ReviewLayoutRow(file_id="1", mute=True, gain=-2.0),
                                ReviewLayoutRow(file_id="2::ch1", solo=True, balance=15.0),
                            ),
                        ),
                    ),
                    formulas=(
                        ReviewFormula(
                            id="f1",
                            add=("1",),
                            subtract=("2::ch0",),
                            name="My formula",
                        ),
                    ),
                )
            }
        }
    )

    store.save(slug, state)
    loaded = store.load(slug)

    assert loaded == state


def test_review_store_rejects_duplicate_formula_expression(tmp_path: Path) -> None:
    """The database rejects two formulas with the same normalized expression."""
    store, slug = _store(tmp_path)
    state = ReviewState(
        tracks={
            "01. Artist - Song": {
                "Instrumental": ReviewVariantState(
                    formulas=(
                        ReviewFormula(id="f1", add=("1",), subtract=("2",)),
                        ReviewFormula(id="f2", add=("1",), subtract=("2",)),
                    )
                )
            }
        }
    )
    with pytest.raises(ValueError, match="invalid review state"):
        store.save(slug, state)


def test_review_store_prevents_deleting_referenced_media(tmp_path: Path) -> None:
    """Deleting a media row referenced by a layout is rejected by the database."""
    store, slug = _store(tmp_path)
    state = ReviewState(
        tracks={
            "01. Artist - Song": {
                "Instrumental": ReviewVariantState(
                    layouts=(
                        ReviewLayout(
                            id="layout-1",
                            name="Main",
                            rows=(ReviewLayoutRow(file_id="1"),),
                        ),
                    )
                )
            }
        }
    )
    store.save(slug, state)
    factory = create_session_factory(tmp_path / "l16a.db")
    with pytest.raises(IntegrityError), factory() as session, session.begin():
        media = session.get(MediaFileRow, 1)
        assert media is not None
        session.delete(media)


def test_review_store_ignores_unknown_projects_and_missing_workspaces(tmp_path: Path) -> None:
    """Unknown project keys are ignored and invalid slugs are rejected."""
    store, slug = _store(tmp_path)
    store.save(
        slug,
        ReviewState(
            tracks={
                "unknown": {
                    "Instrumental": ReviewVariantState(
                        comments=(ReviewComment(id="c1", time_seconds=1, text="x"),)
                    )
                }
            }
        ),
    )
    assert store.load(slug).tracks == {}
    assert store.load("missing").tracks == {}
    with pytest.raises(ValueError, match="invalid workspace slug"):
        store.load("../escape")
    with pytest.raises(FileNotFoundError, match="workspace not found"):
        store.save("missing", ReviewState())
