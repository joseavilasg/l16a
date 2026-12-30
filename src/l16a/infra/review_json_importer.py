"""One-time import of legacy review.json files into SQLite."""

from __future__ import annotations

import base64
import logging
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from l16a.application.ports.review_store import ReviewStorePort
from l16a.domain.review import (
    ReviewFormula,
    ReviewLayout,
    ReviewLayoutRow,
    ReviewState,
    ReviewVariantState,
)
from l16a.infra.database import MediaFileRow
from l16a.infra.legacy_review import REVIEW_FILE_NAME, JsonReviewStore

_LOGGER = logging.getLogger(__name__)


class ReviewJsonImporter:
    """Import legacy review.json comments, layouts and formulas once per workspace."""

    def __init__(
        self,
        workspaces_root: Path,
        store: ReviewStorePort,
        session_factory: sessionmaker[Session] | None = None,
    ) -> None:
        """Store the workspace input root, the review store and the database factory."""
        self._root = workspaces_root.resolve()
        self._store = store
        self._session_factory = session_factory

    def import_legacy(self) -> int:
        """Import workspaces without database review rows and return how many were added."""
        if not self._root.is_dir():
            return 0
        legacy = JsonReviewStore(self._root)
        imported = 0
        for folder in sorted(entry for entry in self._root.iterdir() if entry.is_dir()):
            if not (folder / REVIEW_FILE_NAME).is_file():
                continue
            slug = folder.name
            try:
                if self._store.load(slug).tracks:
                    continue
                state = legacy.load(slug)
                if not state.tracks:
                    continue
                translated = self._translate_legacy_terms(state)
                if not translated.tracks:
                    continue
                self._store.save(slug, translated)
                imported += 1
            except (OSError, ValueError) as error:
                _LOGGER.warning("skipping legacy review in %s: %s", folder, error)
        return imported

    def _translate_legacy_terms(self, state: ReviewState) -> ReviewState:
        if self._session_factory is None:
            return state
        with self._session_factory() as session:
            by_path = {row.path: row.id for row in session.scalars(select(MediaFileRow)).all()}
        tracks: dict[str, dict[str, ReviewVariantState]] = {}
        for project, variants in state.tracks.items():
            translated_variants: dict[str, ReviewVariantState] = {}
            for variant, variant_state in variants.items():
                layouts = tuple(
                    _translate_layout(layout, by_path) for layout in variant_state.layouts
                )
                formulas = tuple(
                    _translate_formula(formula, by_path)
                    for formula in variant_state.formulas
                    if _formula_terms_resolve(formula, by_path)
                )
                translated_variants[variant] = ReviewVariantState(
                    comments=variant_state.comments,
                    layouts=layouts,
                    formulas=formulas,
                )
            tracks[project] = translated_variants
        return ReviewState(version=state.version, tracks=tracks)


def _translate_layout(layout: ReviewLayout, by_path: dict[str, int]) -> ReviewLayout:
    rows: list[ReviewLayoutRow] = []
    for row in layout.rows:
        translated = _translate_term(row.file_id, by_path)
        if translated is None:
            continue
        rows.append(
            ReviewLayoutRow(
                file_id=translated,
                mute=row.mute,
                solo=row.solo,
                gain=row.gain,
                balance=row.balance,
            )
        )
    return ReviewLayout(id=layout.id, name=layout.name, rows=tuple(rows))


def _formula_terms_resolve(formula: ReviewFormula, by_path: dict[str, int]) -> bool:
    terms = (*formula.add, *formula.subtract)
    return bool(terms) and all(_translate_term(term, by_path) is not None for term in terms)


def _translate_formula(formula: ReviewFormula, by_path: dict[str, int]) -> ReviewFormula:
    add = tuple(_translate_term(term, by_path) or "" for term in formula.add)
    subtract = tuple(_translate_term(term, by_path) or "" for term in formula.subtract)
    return ReviewFormula(id=formula.id, add=add, subtract=subtract, name=formula.name)


def _translate_term(term: str, by_path: dict[str, int]) -> str | None:
    base, separator, channel = term.partition("::ch")
    if base.isdigit():
        return term
    try:
        padded = base + "=" * (-len(base) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
    except ValueError:
        return None
    media_id = by_path.get(str(Path(decoded).resolve()))
    if media_id is None:
        return None
    return f"{media_id}::ch{channel}" if separator else str(media_id)
