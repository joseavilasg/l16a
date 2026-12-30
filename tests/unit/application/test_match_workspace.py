"""Tests for the workspace match use case."""

from pathlib import Path

import pytest

from l16a.application.ports.workspace_repository import WorkspaceEntry
from l16a.application.use_cases.match_workspace import MatchWorkspace
from l16a.domain.match import (
    MatchReport,
    MatchResolution,
    MatchStatus,
    ProviderReport,
    ProviderState,
    TrackMatch,
)
from l16a.domain.workspace import Track, TrackSource, TrackSources, Workspace


class FakeMatcher:
    """Return a canned report and record the workspaces it was asked to match."""

    def __init__(self, tracks: tuple[TrackMatch, ...]) -> None:
        self.tracks = tracks
        self.calls: list[tuple[Workspace, tuple[str, ...]]] = []

    def match(self, workspace: Workspace, providers: tuple[str, ...]) -> MatchReport:
        self.calls.append((workspace, providers))
        return MatchReport(
            providers=(ProviderReport(name="tidal", state=ProviderState.READY),),
            tracks=self.tracks,
        )


class FakeWriter:
    """Record every workspace save."""

    def __init__(self) -> None:
        self.saves: list[tuple[str, Workspace]] = []

    def list_workspaces(self) -> tuple[WorkspaceEntry, ...]:
        return ()

    def exists(self, slug: str) -> bool:
        _ = slug
        return False

    def create(self, slug: str, name: str) -> Workspace:
        _ = slug, name
        raise NotImplementedError

    def load(self, slug: str) -> Workspace:
        _ = slug
        raise NotImplementedError

    def save(self, slug: str, workspace: Workspace) -> None:
        self.saves.append((slug, workspace))


def _workspace(*tracks: Track) -> Workspace:
    return Workspace(name="Christmas Came Early", tracks=tracks)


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
) -> tuple[MatchWorkspace, FakeMatcher, FakeWriter]:
    matcher = FakeMatcher(tracks)
    writer = FakeWriter()
    return MatchWorkspace(matcher, writer), matcher, writer


def test_match_stores_matched_sources_and_resolves_the_project_name() -> None:
    """Matched ids, including 360RA, and the default project name are saved."""
    workspace = _workspace(
        Track(
            number=1,
            title="Christmas Came Early",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
        )
    )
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

    report = pipeline.execute(workspace, "workspace", ("tidal", "qobuz", "amazon"))

    assert matcher.calls == [(workspace, ("tidal", "qobuz", "amazon"))]
    assert report.tracks[0].studio.id == "584791181"
    assert len(writer.saves) == 1
    path, saved = writer.saves[0]
    assert path == "workspace"
    assert saved.tracks[0].audiost_project == "01. LISA - Christmas Came Early"
    assert saved.tracks[0].sources == TrackSources(
        studio=TrackSource(provider="tidal", id="584791181"),
        atmos=TrackSource(provider="tidal", id="584792237"),
        sony_360ra=TrackSource(provider="amazon", id="B0HTGSD8FG"),
    )


def test_match_keeps_an_explicit_project_name() -> None:
    """An explicit project is not replaced by the derived one."""
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="lisa cce",
        )
    )
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "1"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(workspace, "workspace", ("tidal",))

    assert writer.saves[0][1].tracks[0].audiost_project == "lisa cce"


def test_match_preserves_existing_sources_without_force() -> None:
    """Stored ids win over a new match until --force is used."""
    existing = TrackSources(studio=TrackSource(provider="qobuz", id="old"))
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            sources=existing,
        )
    )
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "new"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(workspace, "workspace", ("tidal",))

    saved = writer.saves[0][1]
    assert saved.tracks[0].sources.studio == TrackSource("qobuz", "old")
    assert saved.tracks[0].audiost_project == "01. LISA - Song"


def test_match_overwrites_existing_sources_with_force() -> None:
    """Force replaces stored ids when the new resolution matched."""
    existing = TrackSources(studio=TrackSource(provider="qobuz", id="old"))
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=existing,
        )
    )
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "new"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(workspace, "workspace", ("tidal",), force=True)

    assert writer.saves[0][1].tracks[0].sources.studio == TrackSource("tidal", "new")


def test_match_force_does_not_erase_existing_sources_when_unresolved() -> None:
    """An ambiguous or missing role keeps the stored id even with force."""
    existing = TrackSources(studio=TrackSource(provider="qobuz", id="old"))
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=existing,
        )
    )
    pipeline, _, writer = _pipeline(
        (
            _track_match(
                1,
                MatchResolution(status=MatchStatus.AMBIGUOUS),
                MatchResolution(status=MatchStatus.MISSING),
            ),
        )
    )

    pipeline.execute(workspace, "workspace", ("tidal",), force=True)

    assert writer.saves == []


def test_match_stores_nothing_for_ambiguous_or_missing_roles() -> None:
    """Unresolved roles stay absent while the project name is persisted."""
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
        )
    )
    pipeline, _, writer = _pipeline(
        (
            _track_match(
                1,
                MatchResolution(status=MatchStatus.AMBIGUOUS),
                MatchResolution(status=MatchStatus.MISSING),
            ),
        )
    )

    pipeline.execute(workspace, "workspace", ("tidal",))

    saved = writer.saves[0][1]
    assert saved.tracks[0].sources.is_empty()
    assert saved.tracks[0].audiost_project == "01. LISA - Song"


def test_match_stores_only_the_resolved_role() -> None:
    """A studio-only match leaves Atmos and 360RA absent."""
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
        )
    )
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "1"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(workspace, "workspace", ("tidal",))

    sources = writer.saves[0][1].tracks[0].sources
    assert sources.studio == TrackSource("tidal", "1")
    assert sources.atmos is None
    assert sources.sony_360ra is None


def test_match_preserves_existing_sony_360ra_source_without_force() -> None:
    """A stored 360RA id is kept until --force replaces it."""
    existing = TrackSources(sony_360ra=TrackSource(provider="amazon", id="old"))
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=existing,
        )
    )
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

    pipeline.execute(workspace, "workspace", ("amazon",))

    assert writer.saves == []
    assert workspace.tracks[0].sources.sony_360ra == TrackSource("amazon", "old")


def test_match_overwrites_existing_sony_360ra_source_with_force() -> None:
    """Force replaces a matched 360RA id."""
    existing = TrackSources(sony_360ra=TrackSource(provider="amazon", id="old"))
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=existing,
        )
    )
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

    pipeline.execute(workspace, "workspace", ("amazon",), force=True)

    assert writer.saves[0][1].tracks[0].sources.sony_360ra == TrackSource("amazon", "new")


def test_match_does_not_save_when_nothing_changed() -> None:
    """A fully explicit manifest with identical ids is left untouched."""
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=TrackSources(studio=TrackSource("tidal", "1")),
        )
    )
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "1"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    pipeline.execute(workspace, "workspace", ("tidal",))

    assert writer.saves == []


def test_match_maps_results_by_track_number() -> None:
    """Report order does not matter; each result lands on its track."""
    workspace = _workspace(
        Track(
            number=1,
            title="First",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="first",
        ),
        Track(
            number=2,
            title="Second",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="second",
        ),
    )
    pipeline, _, writer = _pipeline(
        (
            _track_match(2, _matched("tidal", "two"), MatchResolution(status=MatchStatus.MISSING)),
            _track_match(1, _matched("tidal", "one"), MatchResolution(status=MatchStatus.MISSING)),
        )
    )

    pipeline.execute(workspace, "workspace", ("tidal",))

    tracks = writer.saves[0][1].tracks
    assert tracks[0].sources.studio == TrackSource("tidal", "one")
    assert tracks[1].sources.studio == TrackSource("tidal", "two")


def test_match_raises_when_a_track_is_missing_from_the_report() -> None:
    """A partial matcher response is an error and nothing is saved."""
    workspace = _workspace(
        Track(
            number=1,
            title="First",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
        ),
        Track(
            number=2,
            title="Second",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
        ),
    )
    pipeline, _, writer = _pipeline(
        (_track_match(1, _matched("tidal", "1"), MatchResolution(status=MatchStatus.MISSING)),)
    )

    with pytest.raises(RuntimeError, match="track 02"):
        pipeline.execute(workspace, "workspace", ("tidal",))

    assert writer.saves == []
