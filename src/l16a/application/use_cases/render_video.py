"""Render one video at a measured loudness."""

from l16a.application.ports.loudness_analyzer import LoudnessAnalyzer
from l16a.application.ports.video_renderer import VideoRenderer
from l16a.domain.progress import ProgressCallback
from l16a.domain.render import RenderResult, RenderSpec


class RenderVideo:
    """Measure the audio, compute the gain and render the video."""

    def __init__(self, analyzer: LoudnessAnalyzer, renderer: VideoRenderer) -> None:
        """Store the ports this use case depends on."""
        self._analyzer = analyzer
        self._renderer = renderer

    def execute(
        self,
        spec: RenderSpec,
        on_progress: ProgressCallback | None = None,
    ) -> RenderResult:
        """Render `spec` into its output path."""
        if spec.gain_db is None:
            measured = self._analyzer.measure(spec.audio)
            gain_db = round(spec.target_lufs - measured.integrated_lufs, 2)
        else:
            measured = None
            gain_db = spec.gain_db

        spec.output.parent.mkdir(parents=True, exist_ok=True)
        self._renderer.render(spec, gain_db, on_progress)
        return RenderResult(output=spec.output, gain_db=gain_db, measured=measured)
