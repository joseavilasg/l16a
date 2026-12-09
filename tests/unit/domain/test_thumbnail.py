"""Tests for thumbnail specifications."""

from pathlib import Path

import pytest

from l16a.domain.thumbnail import ThumbnailLabel, ThumbnailSize, ThumbnailSpec


def test_sizes_map_to_their_frame_width() -> None:
    """The preset names carry the width the layout scales from."""
    assert ThumbnailSize.STANDARD.width == 1920
    assert ThumbnailSize.QHD.width == 2560
    assert ThumbnailSize.UHD.width == 3840


def test_every_size_keeps_the_sixteen_by_nine_ratio() -> None:
    """Each preset width yields an exact 16:9 height."""
    for size in ThumbnailSize:
        spec = ThumbnailSpec(
            cover=Path("cover.png"),
            title="Christmas Came Early",
            label=ThumbnailLabel.DOLBY_ATMOS_MIX,
            width=size.width,
        )
        assert spec.height * 16 == spec.width * 9


def test_height_preserves_the_sixteen_by_nine_ratio() -> None:
    """The output height follows from the requested width."""
    spec = ThumbnailSpec(
        cover=Path("cover.png"),
        title="Christmas Came Early",
        label=ThumbnailLabel.DOLBY_ATMOS_MIX,
        width=2560,
    )

    assert spec.height == 1440


def test_empty_titles_are_rejected() -> None:
    """A thumbnail without a title is not usable."""
    with pytest.raises(ValueError, match="title"):
        ThumbnailSpec(
            cover=Path("cover.png"),
            title="   ",
            label=ThumbnailLabel.INSTRUMENTAL,
        )


def test_width_must_keep_the_image_ratio_scalable() -> None:
    """A width outside a multiple of 16 cannot preserve 16:9."""
    with pytest.raises(ValueError, match="width"):
        ThumbnailSpec(
            cover=Path("cover.png"),
            title="Christmas Came Early",
            label=ThumbnailLabel.INSTRUMENTAL,
            width=1921,
        )
