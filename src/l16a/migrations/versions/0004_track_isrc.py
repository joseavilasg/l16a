"""Add the ISRC to stored tracks.

Revision ID: 0004_track_isrc
Revises: 0003_track_explicit
Create Date: 2026-12-30
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004_track_isrc"
down_revision: str | None = "0003_track_explicit"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the optional ISRC column to tracks."""
    op.add_column("tracks", sa.Column("isrc", sa.String(), nullable=True))


def downgrade() -> None:
    """Drop the ISRC column from tracks."""
    with op.batch_alter_table("tracks") as batch_op:
        batch_op.drop_column("isrc")
