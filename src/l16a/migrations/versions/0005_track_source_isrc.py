"""Add the ISRC to stored track sources.

Revision ID: 0005_track_source_isrc
Revises: 0004_track_isrc
Create Date: 2026-12-30
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005_track_source_isrc"
down_revision: str | None = "0004_track_isrc"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the optional ISRC column to track sources."""
    op.add_column("track_sources", sa.Column("isrc", sa.String(), nullable=True))


def downgrade() -> None:
    """Drop the ISRC column from track sources."""
    with op.batch_alter_table("track_sources") as batch_op:
        batch_op.drop_column("isrc")
