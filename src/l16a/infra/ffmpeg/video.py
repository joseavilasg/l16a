"""Video rendering through ffmpeg."""

from typing import Final

from l16a.domain.progress import ProgressCallback
from l16a.domain.render import RenderSpec
from l16a.infra.ffmpeg.runner import path_argument, run_with_progress

FRAME_RATE: Final = 25
VIDEO_CRF: Final = 18
VIDEO_PRESET: Final = "veryfast"
AUDIO_BITRATE: Final = "320k"
SAMPLE_RATE: Final = 48_000
LIMITER_LIMIT: Final = 0.891  # -1 dBFS


class FfmpegVideoRenderer:
    """Render a still image with an audio track into an MP4."""

    def render(
        self,
        spec: RenderSpec,
        gain_db: float,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        """Render `spec` at the given constant gain."""
        audio_filter = (
            f"volume={gain_db}dB,"
            f"alimiter=limit={LIMITER_LIMIT}:attack=5:release=50:level=false:latency=true"
        )
        run_with_progress(
            [
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-loop",
                "1",
                "-framerate",
                str(FRAME_RATE),
                "-i",
                path_argument(spec.image),
                "-i",
                path_argument(spec.audio),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-c:v",
                "libx264",
                "-tune",
                "stillimage",
                "-preset",
                VIDEO_PRESET,
                "-crf",
                str(VIDEO_CRF),
                "-pix_fmt",
                "yuv420p",
                "-af",
                audio_filter,
                "-c:a",
                "aac",
                "-b:a",
                AUDIO_BITRATE,
                "-ar",
                str(SAMPLE_RATE),
                "-movflags",
                "+faststart",
                "-shortest",
                path_argument(spec.output),
            ],
            on_progress or _ignore_progress,
        )


def _ignore_progress(_: object) -> None:
    """Accept progress reports when the caller does not want them."""
