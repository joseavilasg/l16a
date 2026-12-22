"""Tests for the video render use case."""

from pathlib import Path

from l16a.application.use_cases.render_video import RenderVideo
from l16a.domain.progress import ProgressCallback
from l16a.domain.render import Loudness, RenderSpec


class FakeAnalyzer:
    """Return a fixed loudness measurement."""

    def __init__(self, integrated_lufs: float) -> None:
        self.integrated_lufs = integrated_lufs
        self.calls: list[Path] = []

    def measure(self, audio: Path) -> Loudness:
        self.calls.append(audio)
        return Loudness(integrated_lufs=self.integrated_lufs, true_peak_db=0.5)


class FakeRenderer:
    """Record the gain and the progress callback it was given."""

    def __init__(self) -> None:
        self.gains: list[float] = []
        self.callbacks: list[ProgressCallback | None] = []

    def render(
        self,
        spec: RenderSpec,
        gain_db: float,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        self.gains.append(gain_db)
        self.callbacks.append(on_progress)
        spec.output.write_bytes(b"video")


def _spec(tmp_path: Path, gain_db: float | None = None) -> RenderSpec:
    return RenderSpec(
        image=tmp_path / "cover.png",
        audio=tmp_path / "audio.wav",
        output=tmp_path / "nested" / "video.mp4",
        gain_db=gain_db,
    )


def test_execute_measures_the_audio_and_computes_the_gain(tmp_path: Path) -> None:
    """A quiet instrumental is raised to the target loudness."""
    analyzer = FakeAnalyzer(integrated_lufs=-9.02)
    renderer = FakeRenderer()

    result = RenderVideo(analyzer, renderer).execute(_spec(tmp_path))

    assert result.output == tmp_path / "nested" / "video.mp4"
    assert result.gain_db == round(-14.0 - -9.02, 2)
    assert result.measured is not None
    assert renderer.gains == [round(-14.0 - -9.02, 2)]


def test_execute_attenuates_audio_above_the_target(tmp_path: Path) -> None:
    """A loud master comes down instead of up."""
    analyzer = FakeAnalyzer(integrated_lufs=-5.8)
    renderer = FakeRenderer()

    RenderVideo(analyzer, renderer).execute(_spec(tmp_path))

    assert renderer.gains == [round(-14.0 - -5.8, 2)]


def test_the_progress_callback_reaches_the_renderer(tmp_path: Path) -> None:
    """The use case forwards the reporter without knowing what it draws."""
    renderer = FakeRenderer()
    reports: list[str] = []

    def report(_: object) -> None:
        reports.append("called")

    RenderVideo(FakeAnalyzer(integrated_lufs=-9.02), renderer).execute(_spec(tmp_path), report)

    assert renderer.callbacks == [report]


def test_a_forced_gain_skips_the_measurement(tmp_path: Path) -> None:
    """The caller can override the measured gain."""
    analyzer = FakeAnalyzer(integrated_lufs=-9.02)
    renderer = FakeRenderer()

    result = RenderVideo(analyzer, renderer).execute(_spec(tmp_path, gain_db=3.5))

    assert renderer.gains == [3.5]
    assert result.measured is None
    assert analyzer.calls == []
