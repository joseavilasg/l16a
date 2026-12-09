"""Tests for the thumbnail use case."""

from pathlib import Path

from l16a.application.use_cases.render_thumbnail import RenderThumbnail
from l16a.domain.thumbnail import ThumbnailLabel, ThumbnailSpec


class FakeRenderer:
    """Record render calls and create the requested file."""

    def __init__(self) -> None:
        self.calls: list[tuple[ThumbnailSpec, Path]] = []

    def render(self, spec: ThumbnailSpec, output: Path) -> None:
        self.calls.append((spec, output))
        output.write_bytes(b"thumbnail")


def test_execute_creates_the_destination_directory(tmp_path: Path) -> None:
    """The use case owns the output path and its parent directory."""
    spec = ThumbnailSpec(
        cover=tmp_path / "cover.png",
        title="Christmas Came Early",
        label=ThumbnailLabel.DOLBY_ATMOS_MIX,
    )
    renderer = FakeRenderer()
    output = tmp_path / "nested" / "thumbnail.png"

    result = RenderThumbnail(renderer).execute(spec, output)

    assert result == output
    assert output.is_file()
    assert renderer.calls == [(spec, output)]
