"""Integration tests for the Pillow thumbnail renderer."""

from pathlib import Path

import pytest
from PIL import Image

from l16a.domain.thumbnail import ThumbnailLabel, ThumbnailSpec
from l16a.infra.thumbnails.pillow_renderer import PillowThumbnailRenderer


def _cover(path: Path) -> Path:
    image = Image.new("RGB", (800, 800), (200, 50, 50))
    image.save(path)
    return path


def test_render_writes_a_full_hd_png_with_the_label_bar(tmp_path: Path) -> None:
    """The v2 renderer produces the expected size and label colour."""
    spec = ThumbnailSpec(
        cover=_cover(tmp_path / "cover.png"),
        title="Christmas Came Early",
        label=ThumbnailLabel.DOLBY_ATMOS_MIX,
    )
    output = tmp_path / "thumbnail.png"

    PillowThumbnailRenderer().render(spec, output)

    with Image.open(output) as image:
        assert image.size == (1920, 1080)
        assert image.getpixel((100, 50)) == (180, 75, 210)
        assert image.getpixel((400, 200)) == (200, 50, 50)


def test_a_long_title_stays_inside_the_frame(tmp_path: Path) -> None:
    """Even a title that cannot fit at the minimum size never overflows."""
    spec = ThumbnailSpec(
        cover=_cover(tmp_path / "cover.png"),
        title=" ".join(["conflict", "batter", "solo", "depth"] * 14),
        label=ThumbnailLabel.INSTRUMENTAL,
    )
    output = tmp_path / "thumbnail.png"

    PillowThumbnailRenderer().render(spec, output)

    with Image.open(output) as image:
        title_column = image.crop((1090, 0, 1920, 1080)).convert("L")
        rows = [
            index // title_column.width
            for index, value in enumerate(title_column.tobytes())
            if value > 200
        ]
        assert rows
        assert max(rows) - min(rows) + 1 <= 700


def test_render_scales_to_the_requested_width(tmp_path: Path) -> None:
    """The layout scales without changing the 16:9 output size."""
    spec = ThumbnailSpec(
        cover=_cover(tmp_path / "cover.png"),
        title="Christmas Came Early",
        label=ThumbnailLabel.INSTRUMENTAL,
        width=2560,
    )
    output = tmp_path / "thumbnail.png"

    PillowThumbnailRenderer().render(spec, output)

    with Image.open(output) as image:
        assert image.size == (2560, 1440)


def test_render_writes_a_jpeg_when_the_extension_asks_for_one(tmp_path: Path) -> None:
    """The output extension selects the encoder, not a separate option."""
    spec = ThumbnailSpec(
        cover=_cover(tmp_path / "cover.png"),
        title="Christmas Came Early",
        label=ThumbnailLabel.VOCALS_ONLY,
    )
    output = tmp_path / "thumbnail.jpg"

    PillowThumbnailRenderer().render(spec, output)

    with Image.open(output) as image:
        assert image.format == "JPEG"
        assert image.size == (1920, 1080)


def test_render_rejects_an_unknown_extension(tmp_path: Path) -> None:
    """An extension the renderer cannot write is reported before saving."""
    spec = ThumbnailSpec(
        cover=_cover(tmp_path / "cover.png"),
        title="Christmas Came Early",
        label=ThumbnailLabel.REMIX,
    )

    with pytest.raises(ValueError, match="unsupported output format"):
        PillowThumbnailRenderer().render(spec, tmp_path / "thumbnail.webp")


def test_label_stays_centred_in_the_bar_at_any_width(tmp_path: Path) -> None:
    """The label centres on the scaled bar, not on the base-size bar."""
    spec = ThumbnailSpec(
        cover=_cover(tmp_path / "cover.png"),
        title="Christmas Came Early",
        label=ThumbnailLabel.DOLBY_ATMOS_MIX,
        width=2560,
    )
    output = tmp_path / "thumbnail.png"

    PillowThumbnailRenderer().render(spec, output)

    with Image.open(output) as image:
        bar = image.crop((0, 0, 267, 1440)).convert("L")
        ink_columns = [
            index % bar.width for index, value in enumerate(bar.tobytes()) if value > 200
        ]
        assert ink_columns
        assert abs((min(ink_columns) + max(ink_columns)) / 2 - bar.width / 2) <= 3
