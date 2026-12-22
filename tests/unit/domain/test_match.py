"""Tests for the match result vocabulary."""

from l16a.domain.match import MatchResolution, MatchStatus


def test_matched_resolution_returns_a_track_source() -> None:
    """A matched role exposes its provider and id as a source reference."""
    resolution = MatchResolution(status=MatchStatus.MATCHED, provider="tidal", id="584791181")

    source = resolution.source()

    assert source is not None
    assert source.provider == "tidal"
    assert source.id == "584791181"


def test_ambiguous_resolution_has_no_source() -> None:
    """A role with several candidates is never stored automatically."""
    resolution = MatchResolution(status=MatchStatus.AMBIGUOUS)

    assert resolution.source() is None


def test_missing_resolution_has_no_source() -> None:
    """A role without candidates resolves to nothing."""
    resolution = MatchResolution(status=MatchStatus.MISSING)

    assert resolution.source() is None


def test_matched_resolution_without_id_has_no_source() -> None:
    """A malformed matched role is treated as unresolved."""
    resolution = MatchResolution(status=MatchStatus.MATCHED, provider="tidal")

    assert resolution.source() is None
