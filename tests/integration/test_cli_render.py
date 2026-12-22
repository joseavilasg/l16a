"""Integration test for the render command."""

import shutil
import subprocess
from pathlib import Path

import pytest
from PIL import Image
from typer.testing import CliRunner

from l16a.presentation.cli import app


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")
def test_render_command_writes_the_mp4(tmp_path: Path) -> None:
    """The CLI measures the audio, applies the gain and encodes the video."""
    image = tmp_path / "cover.png"
    Image.new("RGB", (320, 180), (60, 20, 90)).save(image)
    audio = tmp_path / "sine.wav"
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
            "sine=frequency=440:sample_rate=48000:duration=1",
            "-c:a",
            "pcm_s16le",
            str(audio),
        ],
        check=True,
    )
    output = tmp_path / "video.mp4"

    result = CliRunner().invoke(
        app,
        [
            "render",
            "--image",
            str(image),
            "--audio",
            str(audio),
            "--out",
            str(output),
        ],
    )

    assert result.exit_code == 0, result.stdout
    assert output.is_file()
