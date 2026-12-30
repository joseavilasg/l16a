"""Add a display sort order to source roles.

Revision ID: 0002_source_role_sort_order
Revises: 0001_initial
Create Date: 2026-12-30
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_source_role_sort_order"
down_revision: str | None = "0001_initial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add and populate the required source role sort order column."""
    op.add_column(
        "source_roles",
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )
    op.execute(
        sa.text(
            "UPDATE source_roles SET sort_order = CASE key "
            "WHEN 'studio' THEN 1 WHEN 'atmos' THEN 2 WHEN '360ra' THEN 3 END"
        )
    )
    with op.batch_alter_table("source_roles") as batch_op:
        batch_op.alter_column(
            "sort_order",
            existing_type=sa.Integer(),
            nullable=False,
            server_default=None,
        )


def downgrade() -> None:
    """Drop the source role sort order column."""
    with op.batch_alter_table("source_roles") as batch_op:
        batch_op.drop_column("sort_order")
