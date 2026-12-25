"""Tests for the album match use case."""

from pathlib import Path

import pytest

from l16a.application.use_cases.match_album import MatchAlbum
from l16a.domain.album import Album, Track, TrackSource, TrackSources
from l16a.domain.match import (
    MatchReport,
    MatchResolution,
    MatchStatus,
    ProviderReport,
    ProviderState,
    TrackMatch,
)


class FakeMatcher:
    """Return a canned report and record the albums it was asked to match."""

    def __init__(self, tracks: tuple[TrackMatch, ...]) -> None:
        self.tracks = tracks
        self.calls: list[tuple[Album, tuple[str, ...]]] = []

    def match(self, album: Album, providers: tuple[str, ...]) -> MatchReport:
        self.calls.append((album, providers))
        return MatchReport(
            providers=(ProviderReport(name="tidal", state=ProviderState.READY),),
            tracks=self.tracks,
        )


class FakeWriter:
    """Record every manifest save."""

    def __init__(self) -> None:
        self.saves: list[tuple[Path, Album]] = []

    def save(self, path: Path, album: Album) -> None:
        self.saves.append((path, album))


def _album(*tracks: Track) -> Album:
    return Album(
        artist="LISA",
        title="Christmas Came Early",
        year=2026,
        cover=Path("cover.jpg"),
        tracks=tracks,
    )


def _matched(provider: str, track_id: str) -> MatchResolution:
    return MatchResolution(
        status=MatchStatus.MATCHED,
        provider=provider,
        id=track_id,
        quality="FLAC 48 kHz 24-bit",
    )


def _track_match(
    number: int,
    studio: MatchResolution,
    atmos: MatchResolution,
    sony_360ra: MatchResolution | None = None,
) -> TrackMatch:
    return TrackMatch(
        number=number,
        title="Song",
        studio=studio,
        atmos=atmos,
        sony_360ra=sony_360ra
        if sony_360ra is not None
        else MatchResolution(status=MatchStatus.MISSING),
    )


def _pipeline(
    tracks: tuple[TrackMatch, ...],
) -> tuple[MatchAlbum, FakeMatcher, FakeWriter]:
    matcher = FakeMatcher(tracks)
    writer = FakeWriter()
    return MatchAlbum(matcher, writer), matcher, writer


def test_match_stores_matched_sources_and_resolves_the_project_name() -> None:
    """Matched ids, including 360RA, and the default project name are saved."""
    album = _album(Track(number=1, title="Christmas Came Early"))
    pipeline, matcher, writer = _pipeline(
        (
            _track_match(
                1,
                _matched("tidal", "584791181"),
                _matched("tidal", "584792237"),
                _matched("amazon", "B0HTGSD8FG"),
            ),
        )
    )

    report = pipeline.execute(album, Path("album.yaml"), ("tidal", "qobuz", "amazon"))

    assert matcher.calls == [(album, ("tidal", "qobuz", "amazon"))]
    assert report.tracks[0].studio.id == "584791181"
    assert len(writer.saves) == 1
    path, saved = writer.saves[0]
    assert path == Path("album.yaml")
    assert saved.tracks[0].project == "01. LISA - Christmas Came Early"
    assert saved.tracks[0].sources == TrackSources(
        studio=TrackSource(provider="tidal", id="584791181"),
        atmos=TrackSource(provider="tidal", id="584792237"),
        sony_360ra=TrackSource(provider="amazon", id="B0HTGSD8FG"),
    )


def test_match_keeps_an_explicit_project_name() -> None:
    """An explicit project is not replaced by the derived one."""
    album = _album(Track(number=1, title="Song", project="lisa cce"))
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "1"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(album, Path("album.yaml"), ("tidal",))

    assert writer.saves[0][1].tracks[0].project == "lisa cce"


def test_match_preserves_existing_sources_without_force() -> None:
    """Stored ids win over a new match until --force is used."""
    existing = TrackSources(studio=TrackSource(provider="qobuz", id="old"))
    album = _album(Track(number=1, title="Song", sources=existing))
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "new"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(album, Path("album.yaml"), ("tidal",))

    saved = writer.saves[0][1]
    assert saved.tracks[0].sources.studio == TrackSource("qobuz", "old")
    assert saved.tracks[0].project == "01. LISA - Song"


def test_match_overwrites_existing_sources_with_force() -> None:
    """Force replaces stored ids when the new resolution matched."""
    existing = TrackSources(studio=TrackSource(provider="qobuz", id="old"))
    album = _album(Track(number=1, title="Song", project="p", sources=existing))
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "new"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(album, Path("album.yaml"), ("tidal",), force=True)

    assert writer.saves[0][1].tracks[0].sources.studio == TrackSource("tidal", "new")


def test_match_force_does_not_erase_existing_sources_when_unresolved() -> None:
    """An ambiguous or missing role keeps the stored id even with force."""
    existing = TrackSources(studio=TrackSource(provider="qobuz", id="old"))
    album = _album(Track(number=1, title="Song", project="p", sources=existing))
    pipeline, _, writer = _pipeline(
        (
            _track_match(
                1,
                MatchResolution(status=MatchStatus.AMBIGUOUS),
                MatchResolution(status=MatchStatus.MISSING),
            ),
        )
    )

    pipeline.execute(album, Path("album.yaml"), ("tidal",), force=True)

    assert writer.saves == []


def test_match_stores_nothing_for_ambiguous_or_missing_roles() -> None:
    """Unresolved roles stay absent while the project name is persisted."""
    album = _album(Track(number=1, title="Song"))
    pipeline, _, writer = _pipeline(
        (
            _track_match(
                1,
                MatchResolution(status=MatchStatus.AMBIGUOUS),
                MatchResolution(status=MatchStatus.MISSING),
            ),
        )
    )

    pipeline.execute(album, Path("album.yaml"), ("tidal",))

    saved = writer.saves[0][1]
    assert saved.tracks[0].sources.is_empty()
    assert saved.tracks[0].project == "01. LISA - Song"


def test_match_stores_only_the_resolved_role() -> None:
    """A studio-only match leaves Atmos and 360RA absent."""
    album = _album(Track(number=1, title="Song"))
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "1"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(album, Path("album.yaml"), ("tidal",))

    sources = writer.saves[0][1].tracks[0].sources
    assert sources.studio == TrackSource("tidal", "1")
    assert sources.atmos is None
    assert sources.sony_360ra is None


def test_match_preserves_existing_sony_360ra_source_without_force() -> None:
    """A stored 360RA id is kept until --force replaces it."""
    existing = TrackSources(sony_360ra=TrackSource(provider="amazon", id="old"))
    album = _album(Track(number=1, title="Song", project="p", sources=existing))
    pipeline, _, writer = _pipeline(
        (
            _track_match(
                1,
                MatchResolution(status=MatchStatus.MISSING),
                MatchResolution(status=MatchStatus.MISSING),
                _matched("amazon", "new"),
            ),
        )
    )

    pipeline.execute(album, Path("album.yaml"), ("amazon",))

    assert writer.saves == []
    assert album.tracks[0].sources.sony_360ra == TrackSource("amazon", "old")


def test_match_overwrites_existing_sony_360ra_source_with_force() -> None:
    """Force replaces a matched 360RA id."""
    existing = TrackSources(sony_360ra=TrackSource(provider="amazon", id="old"))
    album = _album(Track(number=1, title="Song", project="p", sources=existing))
    pipeline, _, writer = _pipeline(
        (
            _track_match(
                1,
                MatchResolution(status=MatchStatus.MISSING),
                MatchResolution(status=MatchStatus.MISSING),
                _matched("amazon", "new"),
            ),
        )
    )

    pipeline.execute(album, Path("album.yaml"), ("amazon",), force=True)

    assert writer.saves[0][1].tracks[0].sources.sony_360ra == TrackSource("amazon", "new")


def test_match_does_not_save_when_nothing_changed() -> None:
    """A fully explicit manifest with identical ids is left untouched."""
    album = _album(
        Track(
            number=1,
            title="Song",
            project="p",
            sources=TrackSources(studio=TrackSource("tidal", "1")),
        )
    )
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "1"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(album, Path("album.yaml"), ("tidal",))

    assert writer.saves == []


def test_match_maps_results_by_track_number() -> None:
    """Report order does not matter; each result lands on its track."""
    album = _album(
        Track(number=1, title="First", project="first"),
        Track(number=2, title="Second", project="second"),
    )
    pipeline, _, writer = _pipeline(
        (
            _track_match(2, _matched("tidal", "two"), MatchResolution(status=MatchStatus.MISSING)),
            _track_match(1, _matched("tidal", "one"), MatchResolution(status=MatchStatus.MISSING)),
        )
    )

    pipeline.execute(album, Path("album.yaml"), ("tidal",))

    tracks = writer.saves[0][1].tracks
    assert tracks[0].sources.studio == TrackSource("tidal", "one")
    assert tracks[1].sources.studio == TrackSource("tidal", "two")


def test_match_raises_when_a_track_is_missing_from_the_report() -> None:
    """A partial matcher response is an error and nothing is saved."""
    album = _album(
        Track(number=1, title="First"),
        Track(number=2, title="Second"),
    )
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "1"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    with pytest.raises(RuntimeError, match="track 02"):
        pipeline.execute(album, Path("album.yaml"), ("tidal",))

    assert writer.saves == []
