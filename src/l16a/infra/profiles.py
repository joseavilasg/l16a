"""SQLAlchemy-backed source profiles with revision history and soft deletion."""

from __future__ import annotations

from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from l16a.domain.profile import (
    Profile,
    ProfileEntry,
    ProfileRevision,
    ProfileRevisionAction,
)
from l16a.infra.database import (
    ProfileRevisionRow,
    ProfileRow,
    utcnow,
)


class SqlAlchemyProfilesRepository:
    """Store profiles for every audiost project and source in SQLite."""

    def __init__(self, session_factory: sessionmaker[Session], input_root: Path) -> None:
        """Store the session factory and the audiost input root."""
        self._session_factory = session_factory
        self._input_root = input_root.resolve()

    def list_active(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return active profiles for one project and source ordered by id."""
        _validate_project_name(audiost_project)
        _validate_source(source)
        with self._session_factory() as session:
            rows = session.scalars(
                select(ProfileRow)
                .where(
                    ProfileRow.audiost_project == audiost_project,
                    ProfileRow.source == source,
                    ProfileRow.deleted_at.is_(None),
                )
                .order_by(ProfileRow.id)
            ).all()
            return tuple(_entry_from_row(row) for row in rows)

    def list_archived(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return soft-deleted profiles for one project and source."""
        _validate_project_name(audiost_project)
        _validate_source(source)
        with self._session_factory() as session:
            rows = session.scalars(
                select(ProfileRow)
                .where(
                    ProfileRow.audiost_project == audiost_project,
                    ProfileRow.source == source,
                    ProfileRow.deleted_at.is_not(None),
                )
                .order_by(ProfileRow.id)
            ).all()
            return tuple(_entry_from_row(row) for row in rows)

    def create(self, audiost_project: str, source: str, profile: Profile) -> ProfileEntry:
        """Create an active profile and record its first revision."""
        self._require_project_dir(audiost_project)
        _validate_source(source)
        with self._session_factory() as session, session.begin():
            self._ensure_name_free(session, audiost_project, source, profile.name, exclude_id=None)
            now = utcnow()
            row = ProfileRow(
                audiost_project=audiost_project,
                source=source,
                name=profile.name,
                primary_units=list(profile.primary),
                rest_units=list(profile.rest),
                created_at=now,
                updated_at=now,
            )
            session.add(row)
            session.flush()
            _append_revision(session, row, revision=1, action=ProfileRevisionAction.CREATE)
            return _entry_from_row(row)

    def update(
        self,
        audiost_project: str,
        source: str,
        profile_id: int,
        profile: Profile,
    ) -> ProfileEntry:
        """Update an active profile and append a revision."""
        self._require_project_dir(audiost_project)
        _validate_source(source)
        with self._session_factory() as session, session.begin():
            row = self._get_active_row(session, audiost_project, source, profile_id)
            self._ensure_name_free(
                session, audiost_project, source, profile.name, exclude_id=profile_id
            )
            row.name = profile.name
            row.primary_units = list(profile.primary)
            row.rest_units = list(profile.rest)
            row.updated_at = utcnow()
            _append_revision(
                session,
                row,
                revision=_next_revision(session, row.id),
                action=ProfileRevisionAction.UPDATE,
            )
            return _entry_from_row(row)

    def delete(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Soft-delete a profile and append a revision."""
        self._require_project_dir(audiost_project)
        _validate_source(source)
        with self._session_factory() as session, session.begin():
            row = self._get_active_row(session, audiost_project, source, profile_id)
            now = utcnow()
            row.deleted_at = now
            row.updated_at = now
            _append_revision(
                session,
                row,
                revision=_next_revision(session, row.id),
                action=ProfileRevisionAction.DELETE,
            )
            return _entry_from_row(row)

    def restore(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Restore a soft-deleted profile when its name is free."""
        self._require_project_dir(audiost_project)
        _validate_source(source)
        with self._session_factory() as session, session.begin():
            row = session.get(ProfileRow, profile_id)
            if row is None or row.audiost_project != audiost_project or row.source != source:
                msg = f"profile not found: {profile_id}"
                raise LookupError(msg)
            if row.deleted_at is None:
                return _entry_from_row(row)
            self._ensure_name_free(
                session, audiost_project, source, row.name, exclude_id=profile_id
            )
            row.deleted_at = None
            row.updated_at = utcnow()
            _append_revision(
                session,
                row,
                revision=_next_revision(session, row.id),
                action=ProfileRevisionAction.RESTORE,
            )
            return _entry_from_row(row)

    def history(
        self,
        audiost_project: str,
        source: str,
        profile_id: int,
    ) -> tuple[ProfileRevision, ...]:
        """Return every revision of one profile ordered from oldest to newest."""
        _validate_project_name(audiost_project)
        _validate_source(source)
        with self._session_factory() as session:
            row = session.get(ProfileRow, profile_id)
            if row is None or row.audiost_project != audiost_project or row.source != source:
                msg = f"profile not found: {profile_id}"
                raise LookupError(msg)
            revision_rows = session.scalars(
                select(ProfileRevisionRow)
                .where(ProfileRevisionRow.profile_id == profile_id)
                .order_by(ProfileRevisionRow.revision)
            ).all()
            return tuple(_revision_from_row(item) for item in revision_rows)

    def has_profiles(self, audiost_project: str, source: str) -> bool:
        """Return whether any active or archived profile exists for the scope."""
        _validate_project_name(audiost_project)
        _validate_source(source)
        with self._session_factory() as session:
            found = session.scalar(
                select(ProfileRow.id)
                .where(
                    ProfileRow.audiost_project == audiost_project,
                    ProfileRow.source == source,
                )
                .limit(1)
            )
        return found is not None

    def _require_project_dir(self, audiost_project: str) -> Path:
        _validate_project_name(audiost_project)
        project_dir = (self._input_root / audiost_project).resolve()
        if not project_dir.is_relative_to(self._input_root):
            msg = f"audiost project points outside the input root: {audiost_project!r}"
            raise ValueError(msg)
        if not project_dir.is_dir():
            msg = f"audiost project not found: {audiost_project}"
            raise FileNotFoundError(msg)
        return project_dir

    @staticmethod
    def _get_active_row(
        session: Session,
        audiost_project: str,
        source: str,
        profile_id: int,
    ) -> ProfileRow:
        row = session.get(ProfileRow, profile_id)
        if (
            row is None
            or row.audiost_project != audiost_project
            or row.source != source
            or row.deleted_at is not None
        ):
            msg = f"profile not found: {profile_id}"
            raise LookupError(msg)
        return row

    @staticmethod
    def _ensure_name_free(
        session: Session,
        audiost_project: str,
        source: str,
        name: str,
        exclude_id: int | None,
    ) -> None:
        statement = select(ProfileRow.id).where(
            ProfileRow.audiost_project == audiost_project,
            ProfileRow.source == source,
            ProfileRow.name == name,
            ProfileRow.deleted_at.is_(None),
        )
        if exclude_id is not None:
            statement = statement.where(ProfileRow.id != exclude_id)
        if session.scalar(statement.limit(1)) is not None:
            msg = f"active profile already exists: {name!r}"
            raise ValueError(msg)


def _valid_project_name(audiost_project: str) -> bool:
    return (
        bool(audiost_project)
        and audiost_project not in {".", ".."}
        and (Path(audiost_project).name == audiost_project)
    )


def _validate_project_name(audiost_project: str) -> None:
    if not _valid_project_name(audiost_project):
        msg = f"invalid audiost project name: {audiost_project!r}"
        raise ValueError(msg)


def _validate_source(source: str) -> None:
    if not source.strip():
        msg = "profile source cannot be blank"
        raise ValueError(msg)


def _entry_from_row(row: ProfileRow) -> ProfileEntry:
    profile = Profile(
        name=row.name,
        primary=tuple(row.primary_units),
        rest=tuple(row.rest_units),
    )
    return ProfileEntry(id=row.id, profile=profile, deleted_at=row.deleted_at)


def _revision_from_row(row: ProfileRevisionRow) -> ProfileRevision:
    profile = Profile(
        name=row.name,
        primary=tuple(row.primary_units),
        rest=tuple(row.rest_units),
    )
    return ProfileRevision(
        profile_id=row.profile_id,
        revision=row.revision,
        action=ProfileRevisionAction(row.action),
        profile=profile,
        created_at=row.created_at,
    )


def _next_revision(session: Session, profile_id: int) -> int:
    latest = session.scalar(
        select(ProfileRevisionRow.revision)
        .where(ProfileRevisionRow.profile_id == profile_id)
        .order_by(ProfileRevisionRow.revision.desc())
        .limit(1)
    )
    return (latest or 0) + 1


def _append_revision(
    session: Session,
    row: ProfileRow,
    *,
    revision: int,
    action: ProfileRevisionAction,
) -> None:
    session.add(
        ProfileRevisionRow(
            profile_id=row.id,
            revision=revision,
            action=action.value,
            name=row.name,
            primary_units=list(row.primary_units),
            rest_units=list(row.rest_units),
            created_at=utcnow(),
        )
    )
