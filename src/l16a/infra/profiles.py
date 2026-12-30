"""SQLAlchemy-backed source profiles with normalized units and revision history."""

from __future__ import annotations

from pathlib import Path

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, sessionmaker

from l16a.domain.profile import (
    Profile,
    ProfileEntry,
    ProfileRevision,
    ProfileRevisionAction,
)
from l16a.infra.database import (
    AudiostProjectRow,
    ProfileRevisionRow,
    ProfileRevisionUnitRow,
    ProfileRow,
    ProfileUnitRow,
    SourceRoleRow,
    SourceUnitRow,
    utcnow,
)


class SqlAlchemyProfilesRepository:
    """Store profiles for every audiost project and source role in SQLite."""

    def __init__(self, session_factory: sessionmaker[Session], input_root: Path) -> None:
        """Store the session factory and the audiost input root."""
        self._session_factory = session_factory
        self._input_root = input_root.resolve()

    def list_active(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return active profiles for one project and source ordered by id."""
        _validate_project_name(audiost_project)
        _validate_source(source)
        with self._session_factory() as session:
            project = _find_project(session, audiost_project)
            role = _find_role(session, source)
            if project is None or role is None:
                return ()
            rows = session.scalars(
                select(ProfileRow)
                .where(
                    ProfileRow.audiost_project_id == project.id,
                    ProfileRow.source_role_id == role.id,
                    ProfileRow.deleted_at.is_(None),
                )
                .order_by(ProfileRow.id)
            ).all()
            return tuple(_entry_from_row(session, row) for row in rows)

    def list_archived(self, audiost_project: str, source: str) -> tuple[ProfileEntry, ...]:
        """Return soft-deleted profiles for one project and source."""
        _validate_project_name(audiost_project)
        _validate_source(source)
        with self._session_factory() as session:
            project = _find_project(session, audiost_project)
            role = _find_role(session, source)
            if project is None or role is None:
                return ()
            rows = session.scalars(
                select(ProfileRow)
                .where(
                    ProfileRow.audiost_project_id == project.id,
                    ProfileRow.source_role_id == role.id,
                    ProfileRow.deleted_at.is_not(None),
                )
                .order_by(ProfileRow.id)
            ).all()
            return tuple(_entry_from_row(session, row) for row in rows)

    def create(self, audiost_project: str, source: str, profile: Profile) -> ProfileEntry:
        """Create an active profile and record its first revision."""
        _validate_source(source)
        self._require_project_dir(audiost_project)
        with self._session_factory() as session, session.begin():
            project = _get_or_create_project(session, audiost_project)
            role = _require_role(session, source)
            self._ensure_name_free(session, project.id, role.id, profile.name, exclude_id=None)
            now = utcnow()
            row = ProfileRow(
                audiost_project_id=project.id,
                source_role_id=role.id,
                name=profile.name,
                created_at=now,
                updated_at=now,
            )
            session.add(row)
            session.flush()
            self._replace_units(session, row.id, role.id, profile)
            session.flush()
            _append_revision(
                session,
                row,
                role.id,
                revision=1,
                action=ProfileRevisionAction.CREATE,
            )
            return _entry_from_row(session, row)

    def update(
        self,
        audiost_project: str,
        source: str,
        profile_id: int,
        profile: Profile,
    ) -> ProfileEntry:
        """Update an active profile and append a revision."""
        _validate_source(source)
        self._require_project_dir(audiost_project)
        with self._session_factory() as session, session.begin():
            project = _find_project(session, audiost_project)
            role = _find_role(session, source)
            if project is None or role is None:
                msg = f"profile not found: {profile_id}"
                raise LookupError(msg)
            row = self._get_active_row(session, project.id, role.id, profile_id)
            self._ensure_name_free(
                session, project.id, role.id, profile.name, exclude_id=profile_id
            )
            row.name = profile.name
            row.updated_at = utcnow()
            self._replace_units(session, row.id, role.id, profile)
            session.flush()
            _append_revision(
                session,
                row,
                role.id,
                revision=_next_revision(session, row.id),
                action=ProfileRevisionAction.UPDATE,
            )
            return _entry_from_row(session, row)

    def delete(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Soft-delete a profile and append a revision."""
        _validate_source(source)
        self._require_project_dir(audiost_project)
        with self._session_factory() as session, session.begin():
            project = _find_project(session, audiost_project)
            role = _find_role(session, source)
            if project is None or role is None:
                msg = f"profile not found: {profile_id}"
                raise LookupError(msg)
            row = self._get_active_row(session, project.id, role.id, profile_id)
            now = utcnow()
            row.deleted_at = now
            row.updated_at = now
            _append_revision(
                session,
                row,
                role.id,
                revision=_next_revision(session, row.id),
                action=ProfileRevisionAction.DELETE,
            )
            return _entry_from_row(session, row)

    def restore(self, audiost_project: str, source: str, profile_id: int) -> ProfileEntry:
        """Restore a soft-deleted profile when its name is free."""
        _validate_source(source)
        self._require_project_dir(audiost_project)
        with self._session_factory() as session, session.begin():
            project = _find_project(session, audiost_project)
            role = _find_role(session, source)
            if project is None or role is None:
                msg = f"profile not found: {profile_id}"
                raise LookupError(msg)
            row = session.get(ProfileRow, profile_id)
            if row is None or row.audiost_project_id != project.id or row.source_role_id != role.id:
                msg = f"profile not found: {profile_id}"
                raise LookupError(msg)
            if row.deleted_at is None:
                return _entry_from_row(session, row)
            self._ensure_name_free(session, project.id, role.id, row.name, exclude_id=profile_id)
            row.deleted_at = None
            row.updated_at = utcnow()
            _append_revision(
                session,
                row,
                role.id,
                revision=_next_revision(session, row.id),
                action=ProfileRevisionAction.RESTORE,
            )
            return _entry_from_row(session, row)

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
            project = _find_project(session, audiost_project)
            role = _find_role(session, source)
            if project is None or role is None:
                msg = f"profile not found: {profile_id}"
                raise LookupError(msg)
            row = session.get(ProfileRow, profile_id)
            if row is None or row.audiost_project_id != project.id or row.source_role_id != role.id:
                msg = f"profile not found: {profile_id}"
                raise LookupError(msg)
            revision_rows = session.scalars(
                select(ProfileRevisionRow)
                .where(ProfileRevisionRow.profile_id == profile_id)
                .order_by(ProfileRevisionRow.revision)
            ).all()
            return tuple(_revision_from_row(session, row, item) for item in revision_rows)

    def has_profiles(self, audiost_project: str, source: str) -> bool:
        """Return whether any active or archived profile exists for the scope."""
        _validate_project_name(audiost_project)
        _validate_source(source)
        with self._session_factory() as session:
            project = _find_project(session, audiost_project)
            role = _find_role(session, source)
            if project is None or role is None:
                return False
            found = session.scalar(
                select(ProfileRow.id)
                .where(
                    ProfileRow.audiost_project_id == project.id,
                    ProfileRow.source_role_id == role.id,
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
        project_id: int,
        source_role_id: int,
        profile_id: int,
    ) -> ProfileRow:
        row = session.get(ProfileRow, profile_id)
        if (
            row is None
            or row.audiost_project_id != project_id
            or row.source_role_id != source_role_id
            or row.deleted_at is not None
        ):
            msg = f"profile not found: {profile_id}"
            raise LookupError(msg)
        return row

    @staticmethod
    def _ensure_name_free(
        session: Session,
        project_id: int,
        source_role_id: int,
        name: str,
        exclude_id: int | None,
    ) -> None:
        statement = select(ProfileRow.id).where(
            ProfileRow.audiost_project_id == project_id,
            ProfileRow.source_role_id == source_role_id,
            ProfileRow.name == name,
            ProfileRow.deleted_at.is_(None),
        )
        if exclude_id is not None:
            statement = statement.where(ProfileRow.id != exclude_id)
        if session.scalar(statement.limit(1)) is not None:
            msg = f"active profile already exists: {name!r}"
            raise ValueError(msg)

    @staticmethod
    def _replace_units(
        session: Session,
        profile_id: int,
        source_role_id: int,
        profile: Profile,
    ) -> None:
        session.execute(delete(ProfileUnitRow).where(ProfileUnitRow.profile_id == profile_id))
        for side, units in (("primary", profile.primary), ("rest", profile.rest)):
            for position, key in enumerate(units):
                unit_id = _get_or_create_unit(session, source_role_id, key)
                session.add(
                    ProfileUnitRow(
                        profile_id=profile_id,
                        source_unit_id=unit_id,
                        side=side,
                        position=position,
                    )
                )


def _validate_project_name(audiost_project: str) -> None:
    if not _valid_project_name(audiost_project):
        msg = f"invalid audiost project name: {audiost_project!r}"
        raise ValueError(msg)


def _valid_project_name(audiost_project: str) -> bool:
    return (
        bool(audiost_project)
        and audiost_project not in {".", ".."}
        and Path(audiost_project).name == audiost_project
    )


def _validate_source(source: str) -> None:
    if not source.strip():
        msg = "profile source cannot be blank"
        raise ValueError(msg)


def _find_project(session: Session, name: str) -> AudiostProjectRow | None:
    return session.scalar(select(AudiostProjectRow).where(AudiostProjectRow.name == name))


def _get_or_create_project(session: Session, name: str) -> AudiostProjectRow:
    project = _find_project(session, name)
    if project is not None:
        return project
    project = AudiostProjectRow(name=name)
    session.add(project)
    session.flush()
    return project


def _find_role(session: Session, key: str) -> SourceRoleRow | None:
    return session.scalar(select(SourceRoleRow).where(SourceRoleRow.key == key))


def _require_role(session: Session, key: str) -> SourceRoleRow:
    role = _find_role(session, key)
    if role is None:
        msg = f"unsupported profile source: {key!r}"
        raise ValueError(msg)
    return role


def _get_or_create_unit(session: Session, source_role_id: int, key: str) -> int:
    existing = session.scalar(
        select(SourceUnitRow).where(
            SourceUnitRow.source_role_id == source_role_id,
            SourceUnitRow.key == key,
        )
    )
    if existing is not None:
        return existing.id
    max_order = session.scalar(
        select(func.max(SourceUnitRow.sort_order)).where(
            SourceUnitRow.source_role_id == source_role_id
        )
    )
    unit = SourceUnitRow(
        source_role_id=source_role_id,
        key=key,
        label=key,
        sort_order=(max_order or 0) + 1,
    )
    session.add(unit)
    session.flush()
    return unit.id


def _units_from_profile(
    session: Session, profile_id: int
) -> tuple[tuple[str, ...], tuple[str, ...]]:
    rows = session.execute(
        select(ProfileUnitRow.side, SourceUnitRow.key)
        .join(SourceUnitRow, ProfileUnitRow.source_unit_id == SourceUnitRow.id)
        .where(ProfileUnitRow.profile_id == profile_id)
        .order_by(ProfileUnitRow.position)
    ).all()
    primary = tuple(key for side, key in rows if side == "primary")
    rest = tuple(key for side, key in rows if side == "rest")
    return primary, rest


def _profile_from_row(session: Session, row: ProfileRow) -> Profile:
    primary, rest = _units_from_profile(session, row.id)
    return Profile(name=row.name, primary=primary, rest=rest)


def _entry_from_row(session: Session, row: ProfileRow) -> ProfileEntry:
    return ProfileEntry(
        id=row.id,
        profile=_profile_from_row(session, row),
        deleted_at=row.deleted_at,
    )


def _revision_from_row(
    session: Session,
    row: ProfileRow,
    revision: ProfileRevisionRow,
) -> ProfileRevision:
    units = session.execute(
        select(ProfileRevisionUnitRow.side, SourceUnitRow.key)
        .join(SourceUnitRow, ProfileRevisionUnitRow.source_unit_id == SourceUnitRow.id)
        .where(ProfileRevisionUnitRow.revision_id == revision.id)
        .order_by(ProfileRevisionUnitRow.position)
    ).all()
    primary = tuple(key for side, key in units if side == "primary")
    rest = tuple(key for side, key in units if side == "rest")
    return ProfileRevision(
        profile_id=row.id,
        revision=revision.revision,
        action=ProfileRevisionAction(revision.action),
        profile=Profile(name=revision.name, primary=primary, rest=rest),
        created_at=revision.created_at,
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
    source_role_id: int,
    *,
    revision: int,
    action: ProfileRevisionAction,
) -> None:
    profile = _profile_from_row(session, row)
    revision_row = ProfileRevisionRow(
        profile_id=row.id,
        revision=revision,
        action=action.value,
        name=profile.name,
        created_at=utcnow(),
    )
    session.add(revision_row)
    session.flush()
    for side, units in (("primary", profile.primary), ("rest", profile.rest)):
        for position, key in enumerate(units):
            unit_id = _get_or_create_unit(session, source_role_id, key)
            session.add(
                ProfileRevisionUnitRow(
                    revision_id=revision_row.id,
                    source_unit_id=unit_id,
                    side=side,
                    position=position,
                )
            )
