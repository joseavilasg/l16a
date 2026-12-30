"""Integration test for the build command."""

import shutil
import subprocess
from pathlib import Path

import pytest
from PIL import Image
from typer.testing import CliRunner

from l16a.domain.thumbnail import ThumbnailLabel
from l16a.domain.workspace import Track, TrackVersion, Workspace
from l16a.infra.database import create_session_factory
from l16a.infra.workspace_repository import SqlAlchemyWorkspaceRepository
from l16a.presentation.cli import app


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")
def test_build_command_writes_the_thumbnail_and_the_video(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """One manifest entry produces both files in the workspace output folder."""
    monkeypatch.chdir(tmp_path)
    workspace_dir = tmp_path / "in" / "christmas-came-early"
    workspace_dir.mkdir(parents=True)
    Image.new("RGB", (320, 180), (60, 20, 90)).save(workspace_dir / "cover.png")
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
            str(workspace_dir / "vocals.wav"),
        ],
        check=True,
    )
    repository = SqlAlchemyWorkspaceRepository(
        create_session_factory(Path("l16a.db")),
        Path("in"),
    )
    repository.create("christmas-came-early", "Christmas Came Early")
    repository.save(
        "christmas-came-early",
        Workspace(
            name="Christmas Came Early",
            tracks=(
                Track(
                    number=1,
                    title="Christmas Came Early",
                    artist="LISA",
                    album="Christmas Came Early",
                    year=2026,
                    cover=workspace_dir / "cover.png",
                    versions=(
                        TrackVersion(
                            label=ThumbnailLabel.VOCALS_ONLY,
                            audio=workspace_dir / "vocals.wav",
                        ),
                    ),
                ),
            ),
        ),
    )
    output_dir = tmp_path / "out" / "christmas-came-early"

    result = CliRunner().invoke(app, ["build", "christmas-came-early"])

    assert result.exit_code == 0, result.output
    stem = "LISA - Christmas Came Early [VOCALS ONLY] (01)"
    assert (output_dir / f"{stem} - 1920x1080.png").is_file()
    assert (output_dir / f"{stem}.mp4").is_file()
