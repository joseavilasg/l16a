"""Integration test for the build command."""

import shutil
import subprocess
from pathlib import Path

import pytest
from PIL import Image
from typer.testing import CliRunner

from l16a.presentation.cli import app


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")
def test_build_command_writes_the_thumbnail_and_the_video(tmp_path: Path) -> None:
    """One manifest entry produces both files next to each other."""
    Image.new("RGB", (320, 180), (60, 20, 90)).save(tmp_path / "cover.png")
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
            str(tmp_path / "vocals.wav"),
        ],
        check=True,
    )
    manifest = tmp_path / "album.yaml"
    manifest.write_text(
        "artist: LISA\n"
        "album: Christmas Came Early\n"
        "year: 2026\n"
        "cover: cover.png\n"
        "tracks:\n"
        "  - number: 1\n"
        "    title: Christmas Came Early\n"
        "    versions:\n"
        "      - label: VOCALS ONLY\n"
        "        audio: vocals.wav\n",
        encoding="utf-8",
    )
    output_dir = tmp_path / "publish"

    result = CliRunner().invoke(
        app,
        ["build", "--manifest", str(manifest), "--out", str(output_dir)],
    )

    assert result.exit_code == 0, result.output
    stem = "LISA - Christmas Came Early [VOCALS ONLY] (01)"
    assert (output_dir / f"{stem} - 1920x1080.png").is_file()
    assert (output_dir / f"{stem}.mp4").is_file()
