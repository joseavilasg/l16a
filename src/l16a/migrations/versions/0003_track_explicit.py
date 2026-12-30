"""Add the explicit flag to stored tracks.

Revision ID: 0003_track_explicit
Revises: 0002_source_role_sort_order
Create Date: 2026-12-30
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_track_explicit"
down_revision: str | None = "0002_source_role_sort_order"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the explicit flag to tracks."""
    op.add_column(
        "tracks",
        sa.Column("explicit", sa.Boolean(), nullable=False, server_default=sa.text("0")),
    )
    with op.batch_alter_table("tracks") as batch_op:
        batch_op.alter_column(
            "explicit",
            existing_type=sa.Boolean(),
            nullable=False,
            server_default=None,
        )


def downgrade() -> None:
    """Drop the explicit flag from tracks."""
    with op.batch_alter_table("tracks") as batch_op:
        batch_op.drop_column("explicit")
