"""Move the track ISRC to the studio source and drop the track column.

Revision ID: 0006_drop_track_isrc
Revises: 0005_track_source_isrc
Create Date: 2026-12-30
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_drop_track_isrc"
down_revision: str | None = "0005_track_source_isrc"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Store the legacy track ISRC on the studio source and drop tracks.isrc."""
    op.execute(
        sa.text(
            """
            UPDATE track_sources
            SET isrc = (
                SELECT tracks.isrc FROM tracks WHERE tracks.id = track_sources.track_id
            )
            WHERE isrc IS NULL
              AND source_role_id = (SELECT id FROM source_roles WHERE key = 'studio')
              AND EXISTS (
                SELECT 1
                FROM tracks
                WHERE tracks.id = track_sources.track_id AND tracks.isrc IS NOT NULL
              )
            """
        )
    )
    with op.batch_alter_table("tracks") as batch_op:
        batch_op.drop_column("isrc")


def downgrade() -> None:
    """Restore tracks.isrc from the studio source ISRC."""
    op.add_column("tracks", sa.Column("isrc", sa.String(), nullable=True))
    op.execute(
        sa.text(
            """
            UPDATE tracks
            SET isrc = (
                SELECT track_sources.isrc
                FROM track_sources
                WHERE track_sources.track_id = tracks.id
                  AND track_sources.source_role_id = (
                    SELECT id FROM source_roles WHERE key = 'studio'
                  )
            )
            WHERE EXISTS (
                SELECT 1
                FROM track_sources
                WHERE track_sources.track_id = tracks.id
                  AND track_sources.source_role_id = (
                    SELECT id FROM source_roles WHERE key = 'studio'
                  )
                  AND track_sources.isrc IS NOT NULL
            )
            """
        )
    )
