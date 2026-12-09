"""Integration test for the thumbnail CLI command."""

from pathlib import Path

from PIL import Image
from typer.testing import CliRunner

from l16a.presentation.cli import app


def test_thumbnail_command_writes_the_png(tmp_path: Path) -> None:
    """The CLI reaches the renderer through the composition root."""
    cover = tmp_path / "cover.png"
    Image.new("RGB", (800, 800), (20, 80, 160)).save(cover)
    output = tmp_path / "thumbnail.png"

    result = CliRunner().invoke(
        app,
        [
            "thumbnail",
            "--cover",
            str(cover),
            "--title",
            "Christmas Came Early",
            "--label",
            "DOLBY ATMOS MIX",
            "--out",
            str(output),
        ],
    )

    assert result.exit_code == 0
    assert output.is_file()
    with Image.open(output) as image:
        assert image.size == (1920, 1080)


def test_thumbnail_command_renders_the_requested_size(tmp_path: Path) -> None:
    """The size preset drives the output resolution."""
    cover = tmp_path / "cover.png"
    Image.new("RGB", (800, 800), (20, 80, 160)).save(cover)
    output = tmp_path / "thumbnail.jpg"

    result = CliRunner().invoke(
        app,
        [
            "thumbnail",
            "--cover",
            str(cover),
            "--title",
            "Christmas Came Early",
            "--label",
            "VOCALS ONLY",
            "--size",
            "1440p",
            "--out",
            str(output),
        ],
    )

    assert result.exit_code == 0
    with Image.open(output) as image:
        assert image.format == "JPEG"
        assert image.size == (2560, 1440)
