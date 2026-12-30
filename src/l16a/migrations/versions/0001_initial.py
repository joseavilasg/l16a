"""Create the initial l16a database schema.

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-30
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import cast

import sqlalchemy as sa
from alembic import op

TRACKS_ID = "tracks.id"
AUDIOST_PROJECTS_ID = "audiost_projects.id"
SOURCE_ROLES_ID = "source_roles.id"
SOURCE_UNITS_ID = "source_units.id"
VARIANTS_ID = "variants.id"
MEDIA_FILES_ID = "media_files.id"
LAYOUTS_ID = "layouts.id"
FORMULAS_ID = "subtraction_formulas.id"
PROFILES_ID = "profiles.id"
PROFILE_REVISIONS_ID = "profile_revisions.id"
REAL_TYPE = cast("sa.types.TypeEngine[float]", sa.REAL())

revision: str = "0001_initial"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create the initial tables and seed source roles, units and variants."""
    op.create_table(
        "audiost_projects",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("name", sa.String(), nullable=False, unique=True),
    )
    op.create_table(
        "source_roles",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("key", sa.String(length=32), nullable=False, unique=True),
        sa.Column("label", sa.String(), nullable=False),
    )
    op.create_table(
        "source_units",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "source_role_id",
            sa.Integer(),
            sa.ForeignKey(
                SOURCE_ROLES_ID,
                ondelete="CASCADE",
                name="fk_source_units_source_role_id",
            ),
            nullable=False,
        ),
        sa.Column("key", sa.String(), nullable=False),
        sa.Column("label", sa.String(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.UniqueConstraint("source_role_id", "key", name="uq_source_units_role_key"),
    )
    op.create_table(
        "variants",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("key", sa.String(length=32), nullable=False, unique=True),
        sa.Column("label", sa.String(), nullable=False),
        sa.Column(
            "source_role_id",
            sa.Integer(),
            sa.ForeignKey(
                SOURCE_ROLES_ID,
                ondelete="RESTRICT",
                name="fk_variants_source_role_id",
            ),
            nullable=False,
        ),
        sa.Column("sort_order", sa.Integer(), nullable=False),
    )
    op.create_index("ix_variants_source_role_id", "variants", ["source_role_id"])
    op.create_table(
        "workspaces",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("slug", sa.String(length=120), nullable=False, unique=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "tracks",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "workspace_id",
            sa.Integer(),
            sa.ForeignKey(
                "workspaces.id",
                ondelete="CASCADE",
                name="fk_tracks_workspace_id",
            ),
            nullable=False,
        ),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("artist", sa.String(), nullable=False),
        sa.Column("album", sa.String(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("cover_path", sa.String(), nullable=False),
        sa.Column(
            "audiost_project_id",
            sa.Integer(),
            sa.ForeignKey(
                AUDIOST_PROJECTS_ID,
                ondelete="RESTRICT",
                name="fk_tracks_audiost_project_id",
            ),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("workspace_id", "number", name="uq_tracks_workspace_number"),
        sa.UniqueConstraint("audiost_project_id", name="uq_tracks_audiost_project"),
    )
    op.create_table(
        "track_sources",
        sa.Column(
            "track_id",
            sa.Integer(),
            sa.ForeignKey(
                TRACKS_ID,
                ondelete="CASCADE",
                name="fk_track_sources_track_id",
            ),
            primary_key=True,
        ),
        sa.Column(
            "source_role_id",
            sa.Integer(),
            sa.ForeignKey(
                SOURCE_ROLES_ID,
                ondelete="RESTRICT",
                name="fk_track_sources_source_role_id",
            ),
            primary_key=True,
        ),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("external_id", sa.String(), nullable=False),
    )
    op.create_table(
        "track_versions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "track_id",
            sa.Integer(),
            sa.ForeignKey(
                TRACKS_ID,
                ondelete="CASCADE",
                name="fk_track_versions_track_id",
            ),
            nullable=False,
        ),
        sa.Column(
            "variant_id",
            sa.Integer(),
            sa.ForeignKey(
                VARIANTS_ID,
                ondelete="RESTRICT",
                name="fk_track_versions_variant_id",
            ),
            nullable=False,
        ),
        sa.Column("audio_path", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("track_id", "variant_id", name="uq_track_versions_variant"),
    )
    op.create_table(
        "media_files",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "audiost_project_id",
            sa.Integer(),
            sa.ForeignKey(
                AUDIOST_PROJECTS_ID,
                ondelete="RESTRICT",
                name="fk_media_files_audiost_project_id",
            ),
            nullable=False,
        ),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("relative_path", sa.String(), nullable=False),
        sa.Column("path", sa.String(), nullable=False),
        sa.Column("area", sa.String(length=16), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("channels", sa.Integer(), nullable=True),
        sa.Column("artifact", sa.Text(), nullable=True),
        sa.Column("missing_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("audiost_project_id", "path", name="uq_media_files_project_path"),
        sa.CheckConstraint(
            "artifact IS NULL OR json_valid(artifact)",
            name="artifact_json",
        ),
    )
    op.create_table(
        "profiles",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "audiost_project_id",
            sa.Integer(),
            sa.ForeignKey(
                AUDIOST_PROJECTS_ID,
                ondelete="CASCADE",
                name="fk_profiles_audiost_project_id",
            ),
            nullable=False,
        ),
        sa.Column(
            "source_role_id",
            sa.Integer(),
            sa.ForeignKey(
                SOURCE_ROLES_ID,
                ondelete="RESTRICT",
                name="fk_profiles_source_role_id",
            ),
            nullable=False,
        ),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_profiles_audiost_project_id", "profiles", ["audiost_project_id"])
    op.create_index(
        "uq_profiles_active_name",
        "profiles",
        ["audiost_project_id", "source_role_id", "name"],
        unique=True,
        sqlite_where=sa.text("deleted_at IS NULL"),
    )
    op.create_table(
        "profile_units",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "profile_id",
            sa.Integer(),
            sa.ForeignKey(
                PROFILES_ID,
                ondelete="CASCADE",
                name="fk_profile_units_profile_id",
            ),
            nullable=False,
        ),
        sa.Column(
            "source_unit_id",
            sa.Integer(),
            sa.ForeignKey(
                SOURCE_UNITS_ID,
                ondelete="RESTRICT",
                name="fk_profile_units_source_unit_id",
            ),
            nullable=False,
        ),
        sa.Column("side", sa.String(length=16), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.UniqueConstraint("profile_id", "side", "source_unit_id", name="uq_profile_units_member"),
    )
    op.create_table(
        "profile_revisions",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "profile_id",
            sa.Integer(),
            sa.ForeignKey(
                PROFILES_ID,
                ondelete="CASCADE",
                name="fk_profile_revisions_profile_id",
            ),
            nullable=False,
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("action", sa.String(length=16), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("profile_id", "revision", name="uq_profile_revisions_number"),
    )
    op.create_table(
        "profile_revision_units",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "revision_id",
            sa.Integer(),
            sa.ForeignKey(
                PROFILE_REVISIONS_ID,
                ondelete="CASCADE",
                name="fk_profile_revision_units_revision_id",
            ),
            nullable=False,
        ),
        sa.Column(
            "source_unit_id",
            sa.Integer(),
            sa.ForeignKey(
                SOURCE_UNITS_ID,
                ondelete="RESTRICT",
                name="fk_profile_revision_units_source_unit_id",
            ),
            nullable=False,
        ),
        sa.Column("side", sa.String(length=16), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.UniqueConstraint(
            "revision_id",
            "side",
            "source_unit_id",
            name="uq_profile_revision_units_member",
        ),
    )
    op.create_table(
        "comments",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "track_id",
            sa.Integer(),
            sa.ForeignKey(
                TRACKS_ID,
                ondelete="CASCADE",
                name="fk_comments_track_id",
            ),
            nullable=False,
        ),
        sa.Column(
            "variant_id",
            sa.Integer(),
            sa.ForeignKey(
                VARIANTS_ID,
                ondelete="RESTRICT",
                name="fk_comments_variant_id",
            ),
            nullable=False,
        ),
        sa.Column("comment_id", sa.String(), nullable=False),
        sa.Column("time_seconds", REAL_TYPE, nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column(
            "media_file_id",
            sa.Integer(),
            sa.ForeignKey(
                MEDIA_FILES_ID,
                ondelete="RESTRICT",
                name="fk_comments_media_file_id",
            ),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("track_id", "variant_id", "comment_id", name="uq_comments_id"),
    )
    op.create_table(
        "layouts",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "track_id",
            sa.Integer(),
            sa.ForeignKey(
                TRACKS_ID,
                ondelete="CASCADE",
                name="fk_layouts_track_id",
            ),
            nullable=False,
        ),
        sa.Column(
            "variant_id",
            sa.Integer(),
            sa.ForeignKey(
                VARIANTS_ID,
                ondelete="RESTRICT",
                name="fk_layouts_variant_id",
            ),
            nullable=False,
        ),
        sa.Column("layout_id", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("track_id", "variant_id", "layout_id", name="uq_layouts_id"),
    )
    op.create_table(
        "layout_rows",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "layout_id",
            sa.Integer(),
            sa.ForeignKey(
                LAYOUTS_ID,
                ondelete="CASCADE",
                name="fk_layout_rows_layout_id",
            ),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "media_file_id",
            sa.Integer(),
            sa.ForeignKey(
                MEDIA_FILES_ID,
                ondelete="RESTRICT",
                name="fk_layout_rows_media_file_id",
            ),
            nullable=False,
        ),
        sa.Column("channel_index", sa.Integer(), nullable=True),
        sa.Column("mute", sa.Boolean(), nullable=False),
        sa.Column("solo", sa.Boolean(), nullable=False),
        sa.Column("gain", REAL_TYPE, nullable=False),
        sa.Column("balance", REAL_TYPE, nullable=False),
        sa.CheckConstraint(
            "channel_index IS NULL OR channel_index >= 0",
            name="channel_index",
        ),
    )
    op.create_index("ix_layout_rows_layout_id", "layout_rows", ["layout_id"])
    op.create_table(
        "subtraction_formulas",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "track_id",
            sa.Integer(),
            sa.ForeignKey(
                TRACKS_ID,
                ondelete="CASCADE",
                name="fk_subtraction_formulas_track_id",
            ),
            nullable=False,
        ),
        sa.Column(
            "variant_id",
            sa.Integer(),
            sa.ForeignKey(
                VARIANTS_ID,
                ondelete="RESTRICT",
                name="fk_subtraction_formulas_variant_id",
            ),
            nullable=False,
        ),
        sa.Column("formula_id", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=True),
        sa.Column("expression_key", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("track_id", "variant_id", "formula_id", name="uq_formulas_id"),
        sa.UniqueConstraint(
            "track_id",
            "variant_id",
            "expression_key",
            name="uq_formulas_expression",
        ),
    )
    op.create_table(
        "subtraction_formula_terms",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "formula_id",
            sa.Integer(),
            sa.ForeignKey(
                FORMULAS_ID,
                ondelete="CASCADE",
                name="fk_subtraction_formula_terms_formula_id",
            ),
            nullable=False,
        ),
        sa.Column("side", sa.String(length=16), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "media_file_id",
            sa.Integer(),
            sa.ForeignKey(
                MEDIA_FILES_ID,
                ondelete="RESTRICT",
                name="fk_subtraction_formula_terms_media_file_id",
            ),
            nullable=False,
        ),
        sa.Column("channel_index", sa.Integer(), nullable=True),
        sa.CheckConstraint(
            "channel_index IS NULL OR channel_index >= 0",
            name="channel_index",
        ),
    )
    op.create_index(
        "ix_subtraction_formula_terms_formula_id", "subtraction_formula_terms", ["formula_id"]
    )
    _seed_reference_data()


def _seed_reference_data() -> None:
    roles = sa.table(
        "source_roles",
        sa.column("id", sa.Integer),
        sa.column("key", sa.String),
        sa.column("label", sa.String),
    )
    op.bulk_insert(
        roles,
        [
            {"id": 1, "key": "studio", "label": "Studio"},
            {"id": 2, "key": "atmos", "label": "Dolby Atmos"},
            {"id": 3, "key": "360ra", "label": "Sony 360RA"},
        ],
    )
    units = sa.table(
        "source_units",
        sa.column("id", sa.Integer),
        sa.column("source_role_id", sa.Integer),
        sa.column("key", sa.String),
        sa.column("label", sa.String),
        sa.column("sort_order", sa.Integer),
    )
    pairs = [f"{2 * index + 1}-{2 * index + 2}" for index in range(12)]
    op.bulk_insert(
        units,
        [
            {
                "id": index + 1,
                "source_role_id": 3,
                "key": pair,
                "label": pair,
                "sort_order": index + 1,
            }
            for index, pair in enumerate(pairs)
        ],
    )
    variants = sa.table(
        "variants",
        sa.column("id", sa.Integer),
        sa.column("key", sa.String),
        sa.column("label", sa.String),
        sa.column("source_role_id", sa.Integer),
        sa.column("sort_order", sa.Integer),
    )
    op.bulk_insert(
        variants,
        [
            {
                "id": 1,
                "key": "instrumental",
                "label": "Instrumental",
                "source_role_id": 1,
                "sort_order": 1,
            },
            {
                "id": 2,
                "key": "vocals_only",
                "label": "Vocals Only",
                "source_role_id": 1,
                "sort_order": 2,
            },
            {
                "id": 3,
                "key": "dolby_atmos_mix",
                "label": "Dolby Atmos Mix",
                "source_role_id": 2,
                "sort_order": 3,
            },
            {
                "id": 4,
                "key": "360ra_mix",
                "label": "360RA Mix",
                "source_role_id": 3,
                "sort_order": 4,
            },
        ],
    )


def downgrade() -> None:
    """Drop the initial tables."""
    op.drop_index("ix_subtraction_formula_terms_formula_id", table_name="subtraction_formula_terms")
    op.drop_table("subtraction_formula_terms")
    op.drop_table("subtraction_formulas")
    op.drop_index("ix_layout_rows_layout_id", table_name="layout_rows")
    op.drop_table("layout_rows")
    op.drop_table("layouts")
    op.drop_table("comments")
    op.drop_table("profile_revision_units")
    op.drop_table("profile_revisions")
    op.drop_table("profile_units")
    op.drop_index("uq_profiles_active_name", table_name="profiles")
    op.drop_index("ix_profiles_audiost_project_id", table_name="profiles")
    op.drop_table("profiles")
    op.drop_table("media_files")
    op.drop_table("track_versions")
    op.drop_table("track_sources")
    op.drop_table("tracks")
    op.drop_table("workspaces")
    op.drop_index("ix_variants_source_role_id", table_name="variants")
    op.drop_table("variants")
    op.drop_table("source_units")
    op.drop_table("source_roles")
    op.drop_table("audiost_projects")
