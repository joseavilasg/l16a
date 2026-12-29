"""Temporary audio subtraction expressions."""

from __future__ import annotations

from dataclasses import dataclass


class SubtractionTermError(ValueError):
    """A term in a subtraction could not be resolved, probed or decoded."""

    def __init__(self, term_id: str, message: str, *, missing: bool = False) -> None:
        """Store the term id and whether its source is missing."""
        super().__init__(message)
        self.term_id = term_id
        self.missing = missing


@dataclass(frozen=True, slots=True)
class SubtractionExpression:
    """Positive and negative audio terms that form one virtual subtraction."""

    add: tuple[str, ...]
    subtract: tuple[str, ...]

    def __post_init__(self) -> None:
        """Validate the expression before it reaches the audio adapter."""
        if not self.add:
            msg = "subtraction requires at least one positive term"
            raise ValueError(msg)
        if not self.subtract:
            msg = "subtraction requires at least one negative term"
            raise ValueError(msg)
        for label, terms in (("positive", self.add), ("negative", self.subtract)):
            if any(not term for term in terms):
                msg = f"empty {label} term"
                raise ValueError(msg)
            if len(set(terms)) != len(terms):
                msg = f"duplicate term in the {label} group"
                raise ValueError(msg)
        overlap = set(self.add) & set(self.subtract)
        if overlap:
            msg = "a term cannot appear in both groups"
            raise ValueError(msg)
