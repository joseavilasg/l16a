"""SQLAlchemy-backed workspace metadata repository and legacy YAML import."""

from __future__ import annotations

import logging
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from l16a.application.ports.workspace_repository import WorkspaceEntry
from l16a.domain.thumbnail import ThumbnailLabel
from l16a.domain.workspace import (
    SourceRole,
    Track,
    TrackSource,
    TrackSources,
    TrackVersion,
    Workspace,
)
from l16a.infra.database import (
    AudiostProjectRow,
    SourceRoleRow,
    TrackRow,
    TrackSourceRow,
    TrackVersionRow,
    VariantRow,
    WorkspaceRow,
    utcnow,
)
from l16a.infra.yaml_manifest import YamlManifestLoader

MANIFEST_NAME = "workspace.yaml"
_LOGGER = logging.getLogger(__name__)
_VARIANT_KEY_BY_LABEL: dict[ThumbnailLabel, str] = {
    ThumbnailLabel.INSTRUMENTAL: "instrumental",
    ThumbnailLabel.VOCALS_ONLY: "vocals_only",
    ThumbnailLabel.DOLBY_ATMOS_MIX: "dolby_atmos_mix",
    ThumbnailLabel.SONY360RA_MIX: "360ra_mix",
}
_LABEL_BY_VARIANT_KEY: dict[str, ThumbnailLabel] = {
    key: label for label, key in _VARIANT_KEY_BY_LABEL.items()
}


class SqlAlchemyWorkspaceRepository:
    """Store workspace metadata in the existing relational tables."""

    def __init__(self, session_factory: sessionmaker[Session], workspaces_root: Path) -> None:
        """Store the session factory and the root of workspace media folders."""
        self._session_factory = session_factory
        self._root = workspaces_root.resolve()

    def list_workspaces(self) -> tuple[WorkspaceEntry, ...]:
        """Return every stored workspace ordered by slug."""
        with self._session_factory() as session:
            rows = session.scalars(select(WorkspaceRow).order_by(WorkspaceRow.slug)).all()
            entries: list[WorkspaceEntry] = []
            for row in rows:
                try:
                    entries.append(
                        WorkspaceEntry(
                            slug=row.slug,
                            workspace=self._workspace_from_row(session, row, check_files=False),
                        )
                    )
                except ValueError as error:
                    _LOGGER.warning("skipping invalid workspace %s: %s", row.slug, error)
            return tuple(entries)

    def exists(self, slug: str) -> bool:
        """Return whether a workspace row exists for `slug`."""
        _validate_slug(slug)
        with self._session_factory() as session:
            found = session.scalar(
                select(WorkspaceRow.id).where(WorkspaceRow.slug == slug).limit(1)
            )
        return found is not None

    def create(self, slug: str, name: str) -> Workspace:
        """Create an empty workspace row and return its domain object."""
        _validate_slug(slug)
        workspace = Workspace(name=name, tracks=())
        with self._session_factory() as session, session.begin():
            if session.scalar(select(WorkspaceRow.id).where(WorkspaceRow.slug == slug).limit(1)):
                msg = f"workspace already exists: {slug!r}"
                raise FileExistsError(msg)
            now = utcnow()
            session.add(
                WorkspaceRow(
                    slug=slug,
                    name=workspace.name,
                    kind=None,
                    created_at=now,
                    updated_at=now,
                )
            )
        (self._root / slug).mkdir(parents=True, exist_ok=True)
        return workspace

    def load(self, slug: str) -> Workspace:
        """Return the workspace for `slug`, validating its media files."""
        _validate_slug(slug)
        with self._session_factory() as session:
            row = session.scalar(select(WorkspaceRow).where(WorkspaceRow.slug == slug))
            if row is None:
                msg = f"workspace not found: {slug}"
                raise FileNotFoundError(msg)
            return self._workspace_from_row(session, row, check_files=True)

    def save(self, slug: str, workspace: Workspace) -> None:
        """Persist workspace metadata, updating tracks in place by number."""
        _validate_slug(slug)
        base = self._root / slug
        try:
            with self._session_factory() as session, session.begin():
                row = session.scalar(select(WorkspaceRow).where(WorkspaceRow.slug == slug))
                now = utcnow()
                if row is None:
                    row = WorkspaceRow(
                        slug=slug,
                        name=workspace.name,
                        kind=None,
                        created_at=now,
                        updated_at=now,
                    )
                    session.add(row)
                    session.flush()
                else:
                    row.name = workspace.name
                    row.updated_at = now
                self._sync_tracks(session, row.id, workspace, base, now)
        except IntegrityError as error:
            msg = f"invalid workspace metadata for {slug!r}: {error.orig}"
            raise ValueError(msg) from error

    @staticmethod
    def _sync_tracks(
        session: Session,
        workspace_id: int,
        workspace: Workspace,
        base: Path,
        now: datetime,
    ) -> None:
        existing_rows = session.scalars(
            select(TrackRow).where(TrackRow.workspace_id == workspace_id)
        ).all()
        existing = {track_row.number: track_row for track_row in existing_rows}
        desired = {track.number: track for track in workspace.tracks}
        for number, track_row in existing.items():
            if number not in desired:
                session.delete(track_row)
        for number, track in desired.items():
            project_id = _get_or_create_project(
                session,
                workspace.audiost_project_name(track),
            )
            track_row = existing.get(number)
            if track_row is None:
                track_row = TrackRow(workspace_id=workspace_id, number=number)
                session.add(track_row)
            track_row.title = track.title
            track_row.artist = track.artist
            track_row.album = track.album
            track_row.year = track.year
            track_row.cover_path = str(_absolute_path(base, track.cover))
            track_row.explicit = track.explicit
            track_row.audiost_project_id = project_id
            track_row.updated_at = now
            session.flush()
            _replace_sources(session, track_row.id, track.sources)
            _replace_versions(session, track_row.id, track.versions, base, now)

    def _workspace_from_row(
        self,
        session: Session,
        row: WorkspaceRow,
        *,
        check_files: bool,
    ) -> Workspace:
        track_rows = session.scalars(
            select(TrackRow).where(TrackRow.workspace_id == row.id).order_by(TrackRow.number)
        ).all()
        tracks = tuple(
            self._track_from_row(session, track_row, check_files=check_files)
            for track_row in track_rows
        )
        return Workspace(name=row.name, tracks=tracks)

    def _track_from_row(
        self,
        session: Session,
        row: TrackRow,
        *,
        check_files: bool,
    ) -> Track:
        cover = _resolved_path(row.cover_path)
        if check_files and not cover.is_file():
            msg = f"cover file not found: {cover}"
            raise ValueError(msg)
        source_rows = session.execute(
            select(TrackSourceRow, SourceRoleRow.key)
            .join(SourceRoleRow, TrackSourceRow.source_role_id == SourceRoleRow.id)
            .where(TrackSourceRow.track_id == row.id)
        ).all()
        sources = _sources_from_rows(source_rows)
        version_rows = session.execute(
            select(TrackVersionRow, VariantRow.key)
            .join(VariantRow, TrackVersionRow.variant_id == VariantRow.id)
            .where(TrackVersionRow.track_id == row.id)
            .order_by(TrackVersionRow.id)
        ).all()
        versions = tuple(
            _version_from_row(version_row, key, check_files=check_files)
            for version_row, key in version_rows
        )
        project = session.get(AudiostProjectRow, row.audiost_project_id)
        if project is None:
            msg = f"audiost project not found for track {row.number}"
            raise ValueError(msg)
        return Track(
            number=row.number,
            title=row.title,
            artist=row.artist,
            album=row.album,
            year=row.year,
            cover=cover,
            audiost_project=project.name,
            sources=sources,
            versions=versions,
            explicit=row.explicit,
        )


class YamlWorkspaceImporter:
    """Import legacy `workspace.yaml` files into the database once."""

    def __init__(
        self,
        repository: SqlAlchemyWorkspaceRepository,
        loader: YamlManifestLoader,
        workspaces_root: Path,
    ) -> None:
        """Store the repository, YAML loader and workspace media root."""
        self._repository = repository
        self._loader = loader
        self._root = workspaces_root.resolve()

    def import_legacy(self) -> int:
        """Import workspaces not present in the database and return how many were added."""
        if not self._root.is_dir():
            return 0
        imported = 0
        for folder in sorted(entry for entry in self._root.iterdir() if entry.is_dir()):
            manifest = folder / MANIFEST_NAME
            if not manifest.is_file() or self._repository.exists(folder.name):
                continue
            try:
                workspace = self._loader.load(manifest)
                self._repository.create(folder.name, workspace.name)
                self._repository.save(folder.name, workspace)
            except (OSError, ValueError) as error:
                _LOGGER.warning("skipping legacy workspace %s: %s", folder.name, error)
                continue
            imported += 1
        return imported


def _validate_slug(slug: str) -> None:
    if not slug or slug in {".", ".."} or slug != slug.strip() or Path(slug).name != slug:
        msg = f"invalid workspace slug: {slug!r}"
        raise ValueError(msg)


def _absolute_path(base: Path, value: Path) -> Path:
    if value.is_absolute():
        return value.resolve()
    from_cwd = (Path.cwd() / value).resolve()
    from_base = (base / value).resolve()
    if from_cwd.is_file() and not from_base.exists():
        return from_cwd
    return from_base


def _resolved_path(value: str) -> Path:
    return Path(value)


def _sources_from_rows(
    rows: Sequence[tuple[TrackSourceRow, str]],
) -> TrackSources:
    values: dict[str, TrackSource] = {}
    for row, role_key in rows:
        try:
            role = SourceRole(role_key)
        except ValueError:
            continue
        values[role.value] = TrackSource(
            provider=row.provider,
            id=row.external_id,
            isrc=row.isrc,
        )
    return TrackSources(
        studio=values.get(SourceRole.STUDIO.value),
        atmos=values.get(SourceRole.ATMOS.value),
        sony_360ra=values.get(SourceRole.SONY_360RA.value),
    )


def _version_from_row(
    row: TrackVersionRow,
    variant_key: str,
    *,
    check_files: bool,
) -> TrackVersion:
    audio = _resolved_path(row.audio_path)
    if check_files and not audio.is_file():
        msg = f"audio file not found: {audio}"
        raise ValueError(msg)
    label = _LABEL_BY_VARIANT_KEY.get(variant_key)
    if label is None:
        msg = f"unsupported variant: {variant_key!r}"
        raise ValueError(msg)
    return TrackVersion(label=label, audio=audio)


def _get_or_create_project(session: Session, name: str) -> int:
    existing = session.scalar(select(AudiostProjectRow).where(AudiostProjectRow.name == name))
    if existing is not None:
        return existing.id
    row = AudiostProjectRow(name=name)
    session.add(row)
    session.flush()
    return row.id


def _replace_sources(session: Session, track_id: int, sources: TrackSources) -> None:
    session.execute(delete(TrackSourceRow).where(TrackSourceRow.track_id == track_id))
    for role, source in sources.items():
        role_row = session.scalar(select(SourceRoleRow).where(SourceRoleRow.key == role.value))
        if role_row is None:
            msg = f"unknown source role: {role.value}"
            raise ValueError(msg)
        session.add(
            TrackSourceRow(
                track_id=track_id,
                source_role_id=role_row.id,
                provider=source.provider,
                external_id=source.id,
                isrc=source.isrc,
            )
        )


def _replace_versions(
    session: Session,
    track_id: int,
    versions: tuple[TrackVersion, ...],
    base: Path,
    now: datetime,
) -> None:
    session.execute(delete(TrackVersionRow).where(TrackVersionRow.track_id == track_id))
    for version in versions:
        variant_key = _VARIANT_KEY_BY_LABEL.get(version.label)
        if variant_key is None:
            msg = f"unsupported variant label: {version.label}"
            raise ValueError(msg)
        variant = session.scalar(select(VariantRow).where(VariantRow.key == variant_key))
        if variant is None:
            msg = f"unknown variant: {variant_key}"
            raise ValueError(msg)
        session.add(
            TrackVersionRow(
                track_id=track_id,
                variant_id=variant.id,
                audio_path=str(_absolute_path(base, version.audio)),
                created_at=now,
            )
        )
