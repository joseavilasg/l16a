"""SQLite-backed review state with normalized variants, media references and units."""

from __future__ import annotations

from collections.abc import Callable, Sequence

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from l16a.domain.review import (
    ReviewComment,
    ReviewFormula,
    ReviewLayout,
    ReviewLayoutRow,
    ReviewState,
    ReviewVariantState,
    formula_expression_key,
)
from l16a.infra.database import (
    AudiostProjectRow,
    ReviewCommentRow,
    ReviewFormulaRow,
    ReviewFormulaTermRow,
    ReviewLayoutCodeRow,
    TrackRow,
    VariantRow,
    WorkspaceRow,
    utcnow,
)
from l16a.infra.database import (
    ReviewLayoutRow as ReviewLayoutRowModel,
)


class SqlAlchemyReviewStore:
    """Persist review state keyed by workspace tracks and variants in SQLite."""

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        """Store the session factory."""
        self._session_factory = session_factory

    def load(self, workspace_slug: str) -> ReviewState:
        """Return the review state for `workspace_slug` grouped by audiost project."""
        _validate_workspace_slug(workspace_slug)
        with self._session_factory() as session:
            workspace = session.scalar(
                select(WorkspaceRow).where(WorkspaceRow.slug == workspace_slug)
            )
            if workspace is None:
                return ReviewState()
            rows = session.execute(
                select(TrackRow, AudiostProjectRow.name)
                .join(AudiostProjectRow, TrackRow.audiost_project_id == AudiostProjectRow.id)
                .where(TrackRow.workspace_id == workspace.id)
                .order_by(TrackRow.number)
            ).all()
            track_map: dict[str, dict[str, ReviewVariantState]] = {}
            for track, project_name in rows:
                variants = self._load_track_variants(session, track.id)
                if variants:
                    track_map[project_name] = variants
            return ReviewState(tracks=track_map)

    def save(self, workspace_slug: str, state: ReviewState) -> None:
        """Replace the review state of `workspace_slug` atomically."""
        _validate_workspace_slug(workspace_slug)
        try:
            with self._session_factory() as session, session.begin():
                workspace = session.scalar(
                    select(WorkspaceRow).where(WorkspaceRow.slug == workspace_slug)
                )
                if workspace is None:
                    msg = f"workspace not found: {workspace_slug}"
                    raise FileNotFoundError(msg)
                rows = session.execute(
                    select(TrackRow, AudiostProjectRow.name)
                    .join(AudiostProjectRow, TrackRow.audiost_project_id == AudiostProjectRow.id)
                    .where(TrackRow.workspace_id == workspace.id)
                ).all()
                tracks = [track for track, _name in rows]
                by_project = {name: track for track, name in rows}
                for track in tracks:
                    _delete_track_review(session, track.id)
                variants_by_label = {
                    row.label: row.id for row in session.scalars(select(VariantRow)).all()
                }
                for project, variants in state.tracks.items():
                    track = by_project.get(project)
                    if track is None:
                        continue
                    for variant, variant_state in variants.items():
                        variant_id = variants_by_label.get(variant)
                        if variant_id is None:
                            msg = f"unsupported review variant: {variant!r}"
                            raise ValueError(msg)
                        _insert_variant(session, track.id, variant_id, variant_state)
        except IntegrityError as error:
            msg = f"invalid review state: {error.orig}"
            raise ValueError(msg) from error

    @staticmethod
    def _load_track_variants(
        session: Session,
        track_id: int,
    ) -> dict[str, ReviewVariantState]:
        comment_rows = session.execute(
            select(ReviewCommentRow, VariantRow.label)
            .join(VariantRow, ReviewCommentRow.variant_id == VariantRow.id)
            .where(ReviewCommentRow.track_id == track_id)
            .order_by(ReviewCommentRow.id)
        ).all()
        layout_rows = session.execute(
            select(ReviewLayoutCodeRow, VariantRow.label)
            .join(VariantRow, ReviewLayoutCodeRow.variant_id == VariantRow.id)
            .where(ReviewLayoutCodeRow.track_id == track_id)
            .order_by(ReviewLayoutCodeRow.id)
        ).all()
        formula_rows = session.execute(
            select(ReviewFormulaRow, VariantRow.label)
            .join(VariantRow, ReviewFormulaRow.variant_id == VariantRow.id)
            .where(ReviewFormulaRow.track_id == track_id)
            .order_by(ReviewFormulaRow.id)
        ).all()
        variant_names = sorted(
            {label for _row, label in comment_rows}
            | {label for _row, label in layout_rows}
            | {label for _row, label in formula_rows}
        )
        comments_by = _group(comment_rows, lambda item: item[1])
        layouts_by = _group(layout_rows, lambda item: item[1])
        formulas_by = _group(formula_rows, lambda item: item[1])
        variants: dict[str, ReviewVariantState] = {}
        for variant in variant_names:
            variants[variant] = ReviewVariantState(
                comments=tuple(
                    ReviewComment(
                        id=row.comment_id,
                        time_seconds=row.time_seconds,
                        text=row.text,
                        media_file_id=(
                            str(row.media_file_id) if row.media_file_id is not None else None
                        ),
                    )
                    for row, _label in comments_by.get(variant, ())
                ),
                layouts=tuple(
                    _layout_from_row(session, row) for row, _label in layouts_by.get(variant, ())
                ),
                formulas=tuple(
                    _formula_from_row(session, row) for row, _label in formulas_by.get(variant, ())
                ),
            )
        return variants


def _layout_from_row(session: Session, row: ReviewLayoutCodeRow) -> ReviewLayout:
    rows = session.scalars(
        select(ReviewLayoutRowModel)
        .where(ReviewLayoutRowModel.layout_id == row.id)
        .order_by(ReviewLayoutRowModel.position)
    ).all()
    return ReviewLayout(
        id=row.layout_id,
        name=row.name,
        rows=tuple(
            ReviewLayoutRow(
                file_id=_term_from_row(item.media_file_id, item.channel_index),
                mute=item.mute,
                solo=item.solo,
                gain=item.gain,
                balance=item.balance,
            )
            for item in rows
        ),
    )


def _formula_from_row(session: Session, row: ReviewFormulaRow) -> ReviewFormula:
    terms = session.scalars(
        select(ReviewFormulaTermRow)
        .where(ReviewFormulaTermRow.formula_id == row.id)
        .order_by(ReviewFormulaTermRow.position)
    ).all()
    add = tuple(
        _term_from_row(term.media_file_id, term.channel_index)
        for term in terms
        if term.side == "add"
    )
    subtract = tuple(
        _term_from_row(term.media_file_id, term.channel_index)
        for term in terms
        if term.side == "subtract"
    )
    return ReviewFormula(
        id=row.formula_id,
        add=add,
        subtract=subtract,
        name=row.name,
    )


def _term_from_row(media_file_id: int | None, channel_index: int | None) -> str:
    base = "" if media_file_id is None else str(media_file_id)
    return f"{base}::ch{channel_index}" if channel_index is not None else base


def _parse_term(value: str) -> tuple[int | None, int | None]:
    base, separator, channel_raw = value.partition("::ch")
    if not base:
        return None, None
    if not base.isdigit():
        msg = f"invalid media file id: {value!r}"
        raise ValueError(msg)
    if separator:
        if not channel_raw.isdigit():
            msg = f"invalid channel term: {value!r}"
            raise ValueError(msg)
        return int(base), int(channel_raw)
    return int(base), None


def _media_id_from_ref(value: str | None) -> int | None:
    if value is None or not value.strip():
        return None
    if not value.isdigit():
        msg = f"invalid media file id: {value!r}"
        raise ValueError(msg)
    return int(value)


def _delete_track_review(session: Session, track_id: int) -> None:
    layout_ids = session.scalars(
        select(ReviewLayoutCodeRow.id).where(ReviewLayoutCodeRow.track_id == track_id)
    ).all()
    if layout_ids:
        session.execute(
            delete(ReviewLayoutRowModel).where(ReviewLayoutRowModel.layout_id.in_(layout_ids))
        )
    session.execute(delete(ReviewLayoutCodeRow).where(ReviewLayoutCodeRow.track_id == track_id))
    formula_ids = session.scalars(
        select(ReviewFormulaRow.id).where(ReviewFormulaRow.track_id == track_id)
    ).all()
    if formula_ids:
        session.execute(
            delete(ReviewFormulaTermRow).where(ReviewFormulaTermRow.formula_id.in_(formula_ids))
        )
    session.execute(delete(ReviewFormulaRow).where(ReviewFormulaRow.track_id == track_id))
    session.execute(delete(ReviewCommentRow).where(ReviewCommentRow.track_id == track_id))


def _insert_variant(
    session: Session,
    track_id: int,
    variant_id: int,
    variant_state: ReviewVariantState,
) -> None:
    now = utcnow()
    for comment in variant_state.comments:
        session.add(
            ReviewCommentRow(
                track_id=track_id,
                variant_id=variant_id,
                comment_id=comment.id,
                time_seconds=comment.time_seconds,
                text=comment.text,
                media_file_id=_media_id_from_ref(comment.media_file_id),
                created_at=now,
                updated_at=now,
            )
        )
    for layout in variant_state.layouts:
        layout_row = ReviewLayoutCodeRow(
            track_id=track_id,
            variant_id=variant_id,
            layout_id=layout.id,
            name=layout.name,
            created_at=now,
            updated_at=now,
        )
        session.add(layout_row)
        session.flush()
        for position, row in enumerate(layout.rows):
            media_id, channel_index = _parse_term(row.file_id)
            session.add(
                ReviewLayoutRowModel(
                    layout_id=layout_row.id,
                    position=position,
                    media_file_id=media_id,
                    channel_index=channel_index,
                    mute=row.mute,
                    solo=row.solo,
                    gain=row.gain,
                    balance=row.balance,
                )
            )
    for formula in variant_state.formulas:
        formula_row = ReviewFormulaRow(
            track_id=track_id,
            variant_id=variant_id,
            formula_id=formula.id,
            name=formula.name,
            expression_key=formula_expression_key(formula.add, formula.subtract),
            created_at=now,
            updated_at=now,
        )
        session.add(formula_row)
        session.flush()
        for side, terms in (("add", formula.add), ("subtract", formula.subtract)):
            for position, term in enumerate(terms):
                media_id, channel_index = _parse_term(term)
                session.add(
                    ReviewFormulaTermRow(
                        formula_id=formula_row.id,
                        side=side,
                        position=position,
                        media_file_id=media_id,
                        channel_index=channel_index,
                    )
                )


def _group[T](items: Sequence[T], key: Callable[[T], str]) -> dict[str, list[T]]:
    result: dict[str, list[T]] = {}
    for item in items:
        result.setdefault(key(item), []).append(item)
    return result


def _validate_workspace_slug(workspace_slug: str) -> None:
    if (
        not workspace_slug
        or workspace_slug in {".", ".."}
        or workspace_slug != workspace_slug.strip()
        or any(separator in workspace_slug for separator in ("/", "\\"))
    ):
        msg = f"invalid workspace slug: {workspace_slug!r}"
        raise ValueError(msg)
