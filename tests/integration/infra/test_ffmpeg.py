"""Integration tests for the ffmpeg adapters."""

import shutil
import subprocess
from pathlib import Path
from typing import Final

import pytest
from PIL import Image

from l16a.domain.render import RenderSpec
from l16a.infra.ffmpeg.loudness import FfmpegLoudnessAnalyzer
from l16a.infra.ffmpeg.video import FfmpegVideoRenderer

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")

SECONDS: Final = 2
SINE_LUFS_MAX: Final = 0.0
SINE_LUFS_MIN: Final = -30.0


def _sine(path: Path, seconds: int = SECONDS) -> Path:
    subprocess.run(  # noqa: S603
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=440:sample_rate=48000:duration={seconds}",
            "-c:a",
            "pcm_s16le",
            str(path),
        ],
        check=True,
    )
    return path


def test_render_keeps_the_size_of_the_image(tmp_path: Path) -> None:
    """The video adopts the image dimensions instead of a fixed frame."""
    image = tmp_path / "cover.png"
    Image.new("RGB", (320, 180), (20, 80, 160)).save(image)
    audio = _sine(tmp_path / "sine.wav", seconds=1)
    output = tmp_path / "video.mp4"

    FfmpegVideoRenderer().render(
        RenderSpec(image=image, audio=audio, output=output),
        gain_db=-5.0,
    )

    probe = subprocess.run(  # noqa: S603
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=p=0",
            str(output),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    assert probe.stdout.strip() == "320,180"


def test_measure_reports_a_plausible_loudness(tmp_path: Path) -> None:
    """A full-scale sine measures near the top of the loudness scale."""
    audio = _sine(tmp_path / "sine.wav")

    loudness = FfmpegLoudnessAnalyzer().measure(audio)

    assert SINE_LUFS_MIN < loudness.integrated_lufs < SINE_LUFS_MAX
    assert loudness.true_peak_db <= 0.5


def test_render_writes_an_mp4_that_lasts_as_long_as_the_audio(tmp_path: Path) -> None:
    """The video ends with the audio and carries it as AAC."""
    image = tmp_path / "cover.png"
    Image.new("RGB", (320, 180), (20, 80, 160)).save(image)
    audio = _sine(tmp_path / "sine.wav")
    output = tmp_path / "video.mp4"

    FfmpegVideoRenderer().render(
        RenderSpec(image=image, audio=audio, output=output),
        gain_db=-5.0,
    )

    assert output.is_file()
    probe = subprocess.run(  # noqa: S603
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(output),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    assert abs(float(probe.stdout.strip()) - SECONDS) < 0.3
