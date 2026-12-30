"""Tests for the workspace acquisition use case."""

from pathlib import Path

import pytest

from l16a.application.ports.audio_downloader import DownloadRequest, DownloadResult
from l16a.application.ports.workspace_repository import WorkspaceEntry
from l16a.application.use_cases.acquire_workspace import AcquireWorkspace
from l16a.domain.workspace import SourceRole, Track, TrackSource, TrackSources, Workspace


class FakeDownloader:
    """Record download requests and write a placeholder file for each one."""

    def __init__(self, error_on: str | None = None) -> None:
        self.requests: list[DownloadRequest] = []
        self.error_on = error_on

    def download(self, request: DownloadRequest) -> DownloadResult:
        self.requests.append(request)
        if self.error_on is not None and request.name == self.error_on:
            msg = "download failed"
            raise RuntimeError(msg)
        path = request.output_dir / f"{request.name}.m4a"
        path.write_bytes(b"audio")
        return DownloadResult(path=path)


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


class FakeObserver:
    """Record download events in order."""

    def __init__(self) -> None:
        self.events: list[tuple[str, str]] = []

    def file_started(self, audiost_project: str, role: SourceRole) -> None:
        self.events.append(("started", f"{audiost_project} [{role.value}]"))

    def file_finished(self, role: SourceRole, path: Path) -> None:
        self.events.append(("finished", f"{role.value}: {path.name}"))

    def file_reused(self, audiost_project: str, role: SourceRole, path: Path) -> None:
        self.events.append(("reused", f"{audiost_project} [{role.value}]: {path.name}"))


def _workspace(*tracks: Track) -> Workspace:
    return Workspace(name="Christmas Came Early", tracks=tracks)


def _sources(
    studio: tuple[str, str] | None = None,
    atmos: tuple[str, str] | None = None,
    sony_360ra: tuple[str, str] | None = None,
) -> TrackSources:
    return TrackSources(
        studio=TrackSource(provider=studio[0], id=studio[1]) if studio else None,
        atmos=TrackSource(provider=atmos[0], id=atmos[1]) if atmos else None,
        sony_360ra=(TrackSource(provider=sony_360ra[0], id=sony_360ra[1]) if sony_360ra else None),
    )


def test_acquire_downloads_both_roles_into_the_project_folder(tmp_path: Path) -> None:
    """Studio and Atmos are requested with their file names under the project."""
    workspace = _workspace(
        Track(
            number=1,
            title="Christmas Came Early",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=_sources(studio=("tidal", "584791181"), atmos=("tidal", "584792237")),
        )
    )
    downloader = FakeDownloader()
    writer = FakeWriter()
    observer = FakeObserver()
    input_dir = tmp_path / "input"

    result = AcquireWorkspace(downloader, writer).execute(
        workspace, "workspace", input_dir, observer
    )

    project_dir = input_dir / "p"
    assert downloader.requests == [
        DownloadRequest(
            provider="tidal",
            track_id="584791181",
            output_dir=project_dir,
            name="studio",
        ),
        DownloadRequest(
            provider="tidal",
            track_id="584792237",
            output_dir=project_dir,
            name="dolby",
        ),
    ]
    assert result.skipped == ()
    assert [(item.role, item.path.name) for item in result.files] == [
        (SourceRole.STUDIO, "studio.m4a"),
        (SourceRole.ATMOS, "dolby.m4a"),
    ]
    assert (project_dir / "studio.m4a").is_file()
    assert observer.events == [
        ("started", "p [studio]"),
        ("finished", "studio: studio.m4a"),
        ("started", "p [atmos]"),
        ("finished", "atmos: dolby.m4a"),
    ]


def test_acquire_creates_the_project_directory(tmp_path: Path) -> None:
    """The project folder is created under the audiost input directory."""
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=_sources(studio=("tidal", "1")),
        )
    )
    input_dir = tmp_path / "input"

    AcquireWorkspace(FakeDownloader(), FakeWriter()).execute(workspace, "workspace", input_dir)

    assert (input_dir / "p" / "studio.m4a").is_file()


def test_acquire_downloads_sony_360ra_with_its_role_name(tmp_path: Path) -> None:
    """A resolved 360RA source downloads to 360ra.* in the project folder."""
    workspace = _workspace(
        Track(
            number=1,
            title="Christmas Came Early",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=_sources(sony_360ra=("amazon", "B0HTGSD8FG")),
        )
    )
    downloader = FakeDownloader()

    result = AcquireWorkspace(downloader, FakeWriter()).execute(
        workspace, "workspace", tmp_path / "input"
    )

    assert downloader.requests == [
        DownloadRequest(
            provider="amazon",
            track_id="B0HTGSD8FG",
            output_dir=tmp_path / "input" / "p",
            name="360ra",
        )
    ]
    assert [(item.role, item.path.name, item.reused) for item in result.files] == [
        (SourceRole.SONY_360RA, "360ra.m4a", False)
    ]


def test_acquire_reuses_an_existing_source_without_downloading(tmp_path: Path) -> None:
    """A file already present in the project folder is returned as-is."""
    workspace = _workspace(
        Track(
            number=1,
            title="Christmas Came Early",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=_sources(
                studio=("tidal", "1"),
                atmos=("tidal", "2"),
                sony_360ra=("amazon", "B0HTGSD8FG"),
            ),
        )
    )
    input_dir = tmp_path / "input"
    project_dir = input_dir / "p"
    project_dir.mkdir(parents=True)
    studio = project_dir / "studio.m4a"
    dolby = project_dir / "dolby.m4a"
    sony = project_dir / "360ra.mp4"
    for path in (studio, dolby, sony):
        path.write_bytes(b"audio")
    (project_dir / "360ra.toml").write_text("profiles = []\n", encoding="utf-8")
    downloader = FakeDownloader()
    observer = FakeObserver()

    result = AcquireWorkspace(downloader, FakeWriter()).execute(
        workspace, "workspace", input_dir, observer
    )

    assert downloader.requests == []
    assert [(item.role, item.path, item.reused) for item in result.files] == [
        (SourceRole.STUDIO, studio, True),
        (SourceRole.ATMOS, dolby, True),
        (SourceRole.SONY_360RA, sony, True),
    ]
    assert observer.events == [
        ("reused", "p [studio]: studio.m4a"),
        ("reused", "p [atmos]: dolby.m4a"),
        ("reused", "p [360ra]: 360ra.mp4"),
    ]


def test_acquire_rejects_ambiguous_existing_sources(tmp_path: Path) -> None:
    """Two files for the same role are reported instead of picking one."""
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=_sources(studio=("tidal", "1")),
        )
    )
    project_dir = tmp_path / "input" / "p"
    project_dir.mkdir(parents=True)
    (project_dir / "studio.m4a").write_bytes(b"a")
    (project_dir / "studio.flac").write_bytes(b"a")

    with pytest.raises(ValueError, match="multiple source files"):
        AcquireWorkspace(FakeDownloader(), FakeWriter()).execute(
            workspace, "workspace", tmp_path / "input"
        )


def test_acquire_downloads_only_the_available_role(tmp_path: Path) -> None:
    """A track with only Atmos downloads dolby.m4a."""
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=_sources(atmos=("tidal", "2")),
        )
    )
    downloader = FakeDownloader()

    result = AcquireWorkspace(downloader, FakeWriter()).execute(
        workspace, "workspace", tmp_path / "input"
    )

    assert [request.name for request in downloader.requests] == ["dolby"]
    assert [item.role for item in result.files] == [SourceRole.ATMOS]


def test_acquire_skips_tracks_without_sources(tmp_path: Path) -> None:
    """Tracks without resolved ids are reported and left alone."""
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
            sources=_sources(studio=("tidal", "2")),
        ),
    )
    input_dir = tmp_path / "input"

    result = AcquireWorkspace(FakeDownloader(), FakeWriter()).execute(
        workspace, "workspace", input_dir
    )

    assert result.skipped == (1,)
    assert not (input_dir / "first").exists()
    assert (input_dir / "second" / "studio.m4a").is_file()


def test_acquire_resolves_default_projects_before_downloading(tmp_path: Path) -> None:
    """A missing project name is derived, saved and used as the folder."""
    workspace = _workspace(
        Track(
            number=1,
            title="Christmas Came Early",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            sources=_sources(studio=("tidal", "1")),
        )
    )
    downloader = FakeDownloader()
    writer = FakeWriter()
    input_dir = tmp_path / "input"

    AcquireWorkspace(downloader, writer).execute(workspace, "workspace", input_dir)

    expected = "01. LISA - Christmas Came Early"
    assert downloader.requests[0].output_dir == input_dir / expected
    assert len(writer.saves) == 1
    assert writer.saves[0][1].tracks[0].audiost_project == expected
    assert (input_dir / expected / "studio.m4a").is_file()


def test_acquire_does_not_save_when_projects_are_already_explicit(tmp_path: Path) -> None:
    """A manifest with explicit projects is not rewritten."""
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=_sources(studio=("tidal", "1")),
        )
    )
    writer = FakeWriter()

    AcquireWorkspace(FakeDownloader(), writer).execute(workspace, "workspace", tmp_path / "input")

    assert writer.saves == []


def test_acquire_keeps_going_with_the_next_track_after_a_track(tmp_path: Path) -> None:
    """Each track is downloaded independently."""
    workspace = _workspace(
        Track(
            number=1,
            title="First",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="first",
            sources=_sources(studio=("tidal", "1")),
        ),
        Track(
            number=2,
            title="Second",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="second",
            sources=_sources(studio=("tidal", "2")),
        ),
    )
    downloader = FakeDownloader()

    result = AcquireWorkspace(downloader, FakeWriter()).execute(
        workspace, "workspace", tmp_path / "input"
    )

    assert [request.track_id for request in downloader.requests] == ["1", "2"]
    assert [item.track_number for item in result.files] == [1, 2]


def test_acquire_propagates_download_errors(tmp_path: Path) -> None:
    """A failed download stops the acquisition with its error."""
    workspace = _workspace(
        Track(
            number=1,
            title="Song",
            artist="LISA",
            album="Christmas Came Early",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="p",
            sources=_sources(studio=("tidal", "1"), atmos=("tidal", "2")),
        )
    )
    downloader = FakeDownloader(error_on="dolby")

    with pytest.raises(RuntimeError, match="download failed"):
        AcquireWorkspace(downloader, FakeWriter()).execute(
            workspace, "workspace", tmp_path / "input"
        )

    assert [request.name for request in downloader.requests] == ["studio", "dolby"]
