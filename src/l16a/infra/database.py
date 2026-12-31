"""SQLite database models, engine setup and Alembic runner."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

from alembic import command
from alembic.config import Config
from sqlalchemy import (
    REAL,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    event,
    text,
)
from sqlalchemy.engine import Dialect, Engine, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from sqlalchemy.types import TypeDecorator

MIGRATIONS_DIR = Path(__file__).resolve().parents[1] / "migrations"
TRACKS_ID = "tracks.id"
AUDIOST_PROJECTS_ID = "audiost_projects.id"
SOURCE_ROLES_ID = "source_roles.id"
VARIANTS_ID = "variants.id"
MEDIA_FILES_ID = "media_files.id"
NAMING_CONVENTION = {
    "ix": "ix_%(table_name)s_%(column_0_name)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s",
    "pk": "pk_%(table_name)s",
}


def utcnow() -> datetime:
    """Return a naive UTC timestamp used for database columns."""
    return datetime.now(UTC).replace(tzinfo=None)


class JsonDocument(TypeDecorator[dict[str, object] | None]):
    """Store a JSON object as SQLite TEXT while exposing a dictionary to Python."""

    impl = Text
    cache_ok = True

    def process_bind_param(
        self,
        value: dict[str, object] | None,
        dialect: Dialect,
    ) -> str | None:
        """Serialize the Python object into JSON text for SQLite."""
        del dialect
        if value is None:
            return None
        return json.dumps(value, separators=(",", ":"))

    def process_result_value(
        self,
        value: str | None,
        dialect: Dialect,
    ) -> dict[str, object] | None:
        """Deserialize JSON text into the Python object stored in SQLite."""
        del dialect
        if value is None:
            return None
        loaded = json.loads(value)
        if not isinstance(loaded, dict):
            msg = "artifact JSON must be an object"
            raise TypeError(msg)
        return cast(dict[str, object], loaded)


class Base(DeclarativeBase):
    """Declarative base for every l16a table."""

    metadata = MetaData(naming_convention=NAMING_CONVENTION)


class AudiostProjectRow(Base):
    """Stable audiost project identity shared by tracks and media files."""

    __tablename__ = "audiost_projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String, unique=True, nullable=False)


class SourceRoleRow(Base):
    """Source role such as studio, atmos or 360ra."""

    __tablename__ = "source_roles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False)


class SourceUnitRow(Base):
    """Channel or channel group available inside one source role."""

    __tablename__ = "source_units"
    __table_args__ = (UniqueConstraint("source_role_id", "key", name="uq_source_units_role_key"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source_role_id: Mapped[int] = mapped_column(
        ForeignKey(SOURCE_ROLES_ID, ondelete="CASCADE"), nullable=False
    )
    key: Mapped[str] = mapped_column(String, nullable=False)
    label: Mapped[str] = mapped_column(String, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False)


class VariantRow(Base):
    """Review or publication variant and its source role."""

    __tablename__ = "variants"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String, nullable=False)
    source_role_id: Mapped[int] = mapped_column(
        ForeignKey(SOURCE_ROLES_ID, ondelete="RESTRICT"), nullable=False, index=True
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False)


class WorkspaceRow(Base):
    """Stored workspace metadata."""

    __tablename__ = "workspaces"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    slug: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    kind: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class TrackRow(Base):
    """Stored track metadata linked to one workspace and one audiost project."""

    __tablename__ = "tracks"
    __table_args__ = (
        UniqueConstraint("workspace_id", "number", name="uq_tracks_workspace_number"),
        UniqueConstraint("audiost_project_id", name="uq_tracks_audiost_project"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False
    )
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String, nullable=False)
    artist: Mapped[str] = mapped_column(String, nullable=False)
    album: Mapped[str] = mapped_column(String, nullable=False)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    cover_path: Mapped[str] = mapped_column(String, nullable=False)
    explicit: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    audiost_project_id: Mapped[int] = mapped_column(
        ForeignKey(AUDIOST_PROJECTS_ID, ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class TrackSourceRow(Base):
    """Stored provider source selected for one track source role."""

    __tablename__ = "track_sources"

    track_id: Mapped[int] = mapped_column(
        ForeignKey(TRACKS_ID, ondelete="CASCADE"), primary_key=True
    )
    source_role_id: Mapped[int] = mapped_column(
        ForeignKey(SOURCE_ROLES_ID, ondelete="RESTRICT"), primary_key=True
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    external_id: Mapped[str] = mapped_column(String, nullable=False)
    isrc: Mapped[str | None] = mapped_column(String, nullable=True)


class TrackVersionRow(Base):
    """Stored final version selected for one track variant."""

    __tablename__ = "track_versions"
    __table_args__ = (UniqueConstraint("track_id", "variant_id", name="uq_track_versions_variant"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    track_id: Mapped[int] = mapped_column(ForeignKey(TRACKS_ID, ondelete="CASCADE"), nullable=False)
    variant_id: Mapped[int] = mapped_column(
        ForeignKey(VARIANTS_ID, ondelete="RESTRICT"), nullable=False
    )
    audio_path: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class MediaFileRow(Base):
    """Indexed metadata of one audiost audio file available to the review."""

    __tablename__ = "media_files"
    __table_args__ = (
        UniqueConstraint("audiost_project_id", "path", name="uq_media_files_project_path"),
        CheckConstraint(
            "artifact IS NULL OR json_valid(artifact)",
            name="artifact_json",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    audiost_project_id: Mapped[int] = mapped_column(
        ForeignKey(AUDIOST_PROJECTS_ID, ondelete="RESTRICT"), nullable=False
    )
    name: Mapped[str] = mapped_column(String, nullable=False)
    relative_path: Mapped[str] = mapped_column(String, nullable=False)
    path: Mapped[str] = mapped_column(String, nullable=False)
    area: Mapped[str] = mapped_column(String(16), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    channels: Mapped[int | None] = mapped_column(Integer, nullable=True)
    artifact: Mapped[dict[str, object] | None] = mapped_column(JsonDocument, nullable=True)
    missing_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class ProfileRow(Base):
    """Current state of one source profile, including soft deletion."""

    __tablename__ = "profiles"
    __table_args__ = (
        Index(
            "uq_profiles_active_name",
            "audiost_project_id",
            "source_role_id",
            "name",
            unique=True,
            sqlite_where=text("deleted_at IS NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    audiost_project_id: Mapped[int] = mapped_column(
        ForeignKey(AUDIOST_PROJECTS_ID, ondelete="CASCADE"), nullable=False, index=True
    )
    source_role_id: Mapped[int] = mapped_column(
        ForeignKey(SOURCE_ROLES_ID, ondelete="RESTRICT"), nullable=False
    )
    name: Mapped[str] = mapped_column(String, nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class ProfileUnitRow(Base):
    """Unit membership in the current primary or rest side of a profile."""

    __tablename__ = "profile_units"
    __table_args__ = (
        UniqueConstraint("profile_id", "side", "source_unit_id", name="uq_profile_units_member"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    profile_id: Mapped[int] = mapped_column(
        ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False
    )
    source_unit_id: Mapped[int] = mapped_column(
        ForeignKey("source_units.id", ondelete="RESTRICT"), nullable=False
    )
    side: Mapped[str] = mapped_column(String(16), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False)


class ProfileRevisionRow(Base):
    """Immutable snapshot of one profile change."""

    __tablename__ = "profile_revisions"
    __table_args__ = (
        UniqueConstraint("profile_id", "revision", name="uq_profile_revisions_number"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    profile_id: Mapped[int] = mapped_column(
        ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False
    )
    revision: Mapped[int] = mapped_column(Integer, nullable=False)
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class ProfileRevisionUnitRow(Base):
    """Frozen unit membership saved in one profile revision."""

    __tablename__ = "profile_revision_units"
    __table_args__ = (
        UniqueConstraint(
            "revision_id",
            "side",
            "source_unit_id",
            name="uq_profile_revision_units_member",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    revision_id: Mapped[int] = mapped_column(
        ForeignKey("profile_revisions.id", ondelete="CASCADE"), nullable=False
    )
    source_unit_id: Mapped[int] = mapped_column(
        ForeignKey("source_units.id", ondelete="RESTRICT"), nullable=False
    )
    side: Mapped[str] = mapped_column(String(16), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False)


class ReviewCommentRow(Base):
    """Timestamped or general note stored for one track variant."""

    __tablename__ = "comments"
    __table_args__ = (
        UniqueConstraint("track_id", "variant_id", "comment_id", name="uq_comments_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    track_id: Mapped[int] = mapped_column(ForeignKey(TRACKS_ID, ondelete="CASCADE"), nullable=False)
    variant_id: Mapped[int] = mapped_column(
        ForeignKey(VARIANTS_ID, ondelete="RESTRICT"), nullable=False
    )
    comment_id: Mapped[str] = mapped_column(String, nullable=False)
    time_seconds: Mapped[float | None] = mapped_column(REAL, nullable=True)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    media_file_id: Mapped[int | None] = mapped_column(
        ForeignKey(MEDIA_FILES_ID, ondelete="RESTRICT"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class ReviewLayoutCodeRow(Base):
    """Named saved layout stored for one track variant."""

    __tablename__ = "layouts"
    __table_args__ = (
        UniqueConstraint("track_id", "variant_id", "layout_id", name="uq_layouts_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    track_id: Mapped[int] = mapped_column(ForeignKey(TRACKS_ID, ondelete="CASCADE"), nullable=False)
    variant_id: Mapped[int] = mapped_column(
        ForeignKey(VARIANTS_ID, ondelete="RESTRICT"), nullable=False
    )
    layout_id: Mapped[str] = mapped_column(String, nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class ReviewLayoutRow(Base):
    """One ordered row of a saved layout with its media reference and mix state."""

    __tablename__ = "layout_rows"
    __table_args__ = (
        CheckConstraint(
            "channel_index IS NULL OR channel_index >= 0",
            name="channel_index",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    layout_id: Mapped[int] = mapped_column(
        ForeignKey("layouts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    media_file_id: Mapped[int] = mapped_column(
        ForeignKey(MEDIA_FILES_ID, ondelete="RESTRICT"), nullable=False
    )
    channel_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    mute: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    solo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    gain: Mapped[float] = mapped_column(REAL, default=0.0, nullable=False)
    balance: Mapped[float] = mapped_column(REAL, default=0.0, nullable=False)


class ReviewFormulaRow(Base):
    """Saved subtraction formula stored for one track variant."""

    __tablename__ = "subtraction_formulas"
    __table_args__ = (
        UniqueConstraint("track_id", "variant_id", "formula_id", name="uq_formulas_id"),
        UniqueConstraint(
            "track_id",
            "variant_id",
            "expression_key",
            name="uq_formulas_expression",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    track_id: Mapped[int] = mapped_column(ForeignKey(TRACKS_ID, ondelete="CASCADE"), nullable=False)
    variant_id: Mapped[int] = mapped_column(
        ForeignKey(VARIANTS_ID, ondelete="RESTRICT"), nullable=False
    )
    formula_id: Mapped[str] = mapped_column(String, nullable=False)
    name: Mapped[str | None] = mapped_column(String, nullable=True)
    expression_key: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class ReviewFormulaTermRow(Base):
    """One normalized term of a saved subtraction formula."""

    __tablename__ = "subtraction_formula_terms"
    __table_args__ = (
        CheckConstraint(
            "channel_index IS NULL OR channel_index >= 0",
            name="channel_index",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    formula_id: Mapped[int] = mapped_column(
        ForeignKey("subtraction_formulas.id", ondelete="CASCADE"), nullable=False, index=True
    )
    side: Mapped[str] = mapped_column(String(16), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    media_file_id: Mapped[int] = mapped_column(
        ForeignKey(MEDIA_FILES_ID, ondelete="RESTRICT"), nullable=False
    )
    channel_index: Mapped[int | None] = mapped_column(Integer, nullable=True)


def _database_url(database_path: Path) -> str:
    return f"sqlite:///{database_path.resolve().as_posix()}"


def run_migrations(database_path: Path) -> None:
    """Bring the SQLite database at `database_path` up to the latest revision."""
    database_path.parent.mkdir(parents=True, exist_ok=True)
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS_DIR))
    config.set_main_option("sqlalchemy.url", _database_url(database_path))
    command.upgrade(config, "head")


def create_session_factory(database_path: Path) -> sessionmaker[Session]:
    """Run migrations and return a session factory for `database_path`."""
    run_migrations(database_path)
    engine = create_engine(_database_url(database_path), connect_args={"check_same_thread": False})
    _configure_sqlite(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _configure_sqlite(engine: Engine) -> None:
    @event.listens_for(engine, "connect")
    def _set_pragmas(dbapi_connection: sqlite3.Connection, _record: object) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()
