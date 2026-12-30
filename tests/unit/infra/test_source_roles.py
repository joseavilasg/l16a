"""Tests for SQLite source role ordering."""

from __future__ import annotations

from pathlib import Path

from l16a.infra.database import create_session_factory
from l16a.infra.source_roles import SqlAlchemySourceRoleOrder


def test_source_role_order_reads_seeded_sort_order(tmp_path: Path) -> None:
    """Source roles come back in their configured display order."""
    order = SqlAlchemySourceRoleOrder(create_session_factory(tmp_path / "l16a.db")).sort_order()

    assert order == {"studio": 1, "atmos": 2, "360ra": 3}
