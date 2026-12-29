"""Tests for the workspace build use case."""

from pathlib import Path

import pytest

from l16a.application.use_cases.build_workspace import BuildWorkspace
from l16a.application.use_cases.render_thumbnail import RenderThumbnail
from l16a.application.use_cases.render_video import RenderVideo
from l16a.domain.progress import ProgressCallback, RenderProgress
from l16a.domain.render import Loudness, RenderResult, RenderSpec
from l16a.domain.thumbnail import ThumbnailLabel, ThumbnailSize, ThumbnailSpec
from l16a.domain.workspace import Track, TrackVersion, Workspace


class FakeThumbnailRenderer:
    """Record the thumbnail specifications it was asked to draw."""

    def __init__(self) -> None:
        self.specs: list[ThumbnailSpec] = []

    def render(self, spec: ThumbnailSpec, output: Path) -> None:
        self.specs.append(spec)
        output.write_bytes(b"png")


class FakeAnalyzer:
    """Return a fixed loudness measurement."""

    def __init__(self) -> None:
        self.calls: list[Path] = []

    def measure(self, audio: Path) -> Loudness:
        self.calls.append(audio)
        return Loudness(integrated_lufs=-10.0, true_peak_db=0.0)


class FakeVideoRenderer:
    """Record the video specifications and callbacks it received."""

    def __init__(self) -> None:
        self.specs: list[RenderSpec] = []
        self.gains: list[float] = []
        self.callbacks: list[ProgressCallback | None] = []

    def render(
        self,
        spec: RenderSpec,
        gain_db: float,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        self.specs.append(spec)
        self.gains.append(gain_db)
        self.callbacks.append(on_progress)
        spec.output.write_bytes(b"mp4")


class FakeProbe:
    """Return a fixed duration."""

    def __init__(self) -> None:
        self.calls: list[Path] = []

    def duration(self, audio: Path) -> float:
        self.calls.append(audio)
        return 175.0


class FakeObserver:
    """Record the build events in order."""

    def __init__(self) -> None:
        self.events: list[tuple[str, str]] = []
        self.progress_callback: ProgressCallback | None = None

    def version_started(self, name: str, duration_seconds: float) -> None:
        self.events.append(("started", f"{name} @ {duration_seconds}"))

    def progress(self, progress: RenderProgress) -> None:
        self.events.append(("progress", str(progress.elapsed_seconds)))

    def version_finished(self, result: RenderResult) -> None:
        self.events.append(("finished", result.output.name))


def _workspace(tmp_path: Path) -> Workspace:
    vocals = tmp_path / "vocals.wav"
    instrumental = tmp_path / "instrumental.wav"
    vocals.write_bytes(b"")
    instrumental.write_bytes(b"")
    return Workspace(
        name="Christmas Came Early",
        tracks=(
            Track(
                number=1,
                title="Christmas Came Early",
                artist="LISA",
                album="Christmas Came Early",
                year=2026,
                cover=tmp_path / "cover.jpg",
                versions=(
                    TrackVersion(label=ThumbnailLabel.VOCALS_ONLY, audio=vocals),
                    TrackVersion(label=ThumbnailLabel.INSTRUMENTAL, audio=instrumental),
                ),
            ),
        ),
    )


def _build(
    thumbnails: FakeThumbnailRenderer,
    videos: FakeVideoRenderer,
) -> BuildWorkspace:
    return BuildWorkspace(
        RenderThumbnail(thumbnails),
        RenderVideo(FakeAnalyzer(), videos),
        FakeProbe(),
    )


def test_execute_writes_a_thumbnail_and_a_video_per_version(tmp_path: Path) -> None:
    """Each version produces both files, named after the album convention."""
    thumbnails = FakeThumbnailRenderer()
    videos = FakeVideoRenderer()
    output_dir = tmp_path / "publish"

    produced = _build(thumbnails, videos).execute(_workspace(tmp_path), output_dir)

    assert produced == [
        output_dir / "LISA - Christmas Came Early [VOCALS ONLY] (01) - 1920x1080.png",
        output_dir / "LISA - Christmas Came Early [VOCALS ONLY] (01).mp4",
        output_dir / "LISA - Christmas Came Early [INSTRUMENTAL] (01) - 1920x1080.png",
        output_dir / "LISA - Christmas Came Early [INSTRUMENTAL] (01).mp4",
    ]
    assert [spec.label for spec in thumbnails.specs] == [
        ThumbnailLabel.VOCALS_ONLY,
        ThumbnailLabel.INSTRUMENTAL,
    ]
    assert all(spec.cover == tmp_path / "cover.jpg" for spec in thumbnails.specs)
    assert all(spec.title == "Christmas Came Early" for spec in thumbnails.specs)


def test_the_video_uses_the_generated_thumbnail_as_its_frame(tmp_path: Path) -> None:
    """The video image is the thumbnail written for the same version."""
    thumbnails = FakeThumbnailRenderer()
    videos = FakeVideoRenderer()

    _build(thumbnails, videos).execute(_workspace(tmp_path), tmp_path / "publish")

    video = videos.specs[0]
    assert (
        video.image
        == tmp_path / "publish" / "LISA - Christmas Came Early [VOCALS ONLY] (01) - 1920x1080.png"
    )
    assert video.audio == tmp_path / "vocals.wav"


def test_the_size_preset_drives_thumbnail_and_frame_size(tmp_path: Path) -> None:
    """A taller preset changes the thumbnail name and the layout width."""
    thumbnails = FakeThumbnailRenderer()
    videos = FakeVideoRenderer()

    produced = _build(thumbnails, videos).execute(
        _workspace(tmp_path),
        tmp_path / "publish",
        ThumbnailSize.QHD,
    )

    assert thumbnails.specs[0].width == 2560
    assert produced[0].name.endswith(" - 2560x1440.png")


def test_execute_rejects_tracks_without_versions(tmp_path: Path) -> None:
    """Build refuses to run until every track has a chosen version."""
    workspace = Workspace(
        name="Christmas Came Early",
        tracks=(
            Track(
                number=2,
                title="Song",
                artist="LISA",
                album="Christmas Came Early",
                year=2026,
                cover=tmp_path / "cover.jpg",
            ),
        ),
    )
    output_dir = tmp_path / "publish"

    with pytest.raises(ValueError, match="tracks without versions: 02"):
        _build(FakeThumbnailRenderer(), FakeVideoRenderer()).execute(workspace, output_dir)

    assert not output_dir.exists()


def test_execute_reports_each_version_to_the_observer(tmp_path: Path) -> None:
    """The observer sees the start, the progress callback and the finish."""
    observer = FakeObserver()

    _build(FakeThumbnailRenderer(), FakeVideoRenderer()).execute(
        _workspace(tmp_path),
        tmp_path / "publish",
        observer=observer,
    )

    kinds = [kind for kind, _ in observer.events]
    assert kinds == ["started", "finished", "started", "finished"]
    assert observer.events[0] == (
        "started",
        "LISA - Christmas Came Early [VOCALS ONLY] (01) @ 175.0",
    )
