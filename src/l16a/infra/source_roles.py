"""SQLite-backed source role ordering."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from l16a.infra.database import SourceRoleRow


class SqlAlchemySourceRoleOrder:
    """Read source role sort orders from SQLite."""

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        """Store the SQLite session factory used for reference data reads."""
        self._session_factory = session_factory

    def sort_order(self) -> dict[str, int]:
        """Return each source role key with its configured sort order."""
        with self._session_factory() as session:
            rows = session.execute(
                select(SourceRoleRow.key, SourceRoleRow.sort_order).order_by(
                    SourceRoleRow.sort_order
                )
            ).all()
            return dict(rows)
