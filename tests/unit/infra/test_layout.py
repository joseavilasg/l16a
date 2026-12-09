"""Tests for the layout helpers shared by the thumbnail renderer."""

from PIL import Image, ImageFont

from l16a.infra.thumbnails.pillow_renderer import (
    FONT_DIR,
    centered_origin,
    fit_font,
    fit_title,
    load_font,
    text_width,
    title_metrics,
    wrap_words,
)


def _font(size: int = 107) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONT_DIR / "Quicksand-Variable.ttf"), size)


def test_wrap_words_keeps_the_text_on_one_line_when_it_fits() -> None:
    """A title narrower than the column is not split."""
    assert wrap_words("Christmas Came Early", _font(), 10_000) == ["Christmas Came Early"]


def test_wrap_words_respects_the_column_width_and_the_word_order() -> None:
    """Every produced line fits and the words stay in order."""
    text = "Christmas Came Early"
    font = _font()

    lines = wrap_words(text, font, 670)

    assert len(lines) > 1
    assert " ".join(lines) == text
    assert all(font.getlength(line) <= 670 for line in lines)


def test_wrap_words_keeps_a_word_wider_than_the_column_whole() -> None:
    """A single word is never broken in the middle."""
    assert wrap_words("unbreakable", _font(), 10) == ["unbreakable"]


def test_centered_origin_aligns_the_middle_pixel_of_the_layer() -> None:
    """The offset comes from the layer size and lands on one pixel."""
    layer = Image.new("RGBA", (59, 631))

    assert centered_origin(layer, (99, 539)) == (70, 224)


def test_centered_origin_keeps_the_pixels_inside_the_target() -> None:
    """The middle pixel of the layer is the one at the target index."""
    layer = Image.new("RGBA", (59, 631))

    left, top = centered_origin(layer, (99, 539))

    assert left + (layer.width - 1) // 2 == 99
    assert top + (layer.height - 1) // 2 == 539


def test_fit_font_keeps_the_initial_size_when_the_text_fits() -> None:
    """A short label is not enlarged beyond the configured size."""
    font = fit_font("Poppins-SemiBold.ttf", "REMIX", 10_000, 81, 3)

    assert font.size == 81


def test_fit_title_keeps_the_initial_size_for_a_short_title() -> None:
    """A title that already fits is not reduced."""
    font, lines = fit_title("Christmas Came Early", 670, 700, 107, 60)

    assert font.size == 107
    assert lines == ["Christmas", "Came Early"]


def test_fit_title_shrinks_a_long_title_until_the_block_fits() -> None:
    """A title of several lines is reduced instead of overflowing the frame."""
    title = (
        "There's a Good Reason These Tables Are Numbered Honey, You Just Haven't Thought of It Yet"
    )

    font, lines = fit_title(title, 670, 700, 107, 60)

    top, bottom, _ = title_metrics(font, lines)
    assert font.size < 107
    assert bottom - top <= 700


def test_fit_title_truncates_when_even_the_minimum_size_overflows() -> None:
    """The block never exceeds the frame, and the cut is marked."""
    title = " ".join(["conflict", "batter", "solo", "depth", "heights"] * 12)

    font, lines = fit_title(title, 670, 700, 107, 60)

    top, bottom, _ = title_metrics(font, lines)
    assert font.size == 60
    assert bottom - top <= 700
    assert lines[-1].endswith("…")


def test_fit_font_shrinks_the_text_until_it_fits() -> None:
    """A label wider than the bar is reduced to the largest size that fits."""
    text = "DOLBY ATMOS STEMS"
    max_width = 420

    font = fit_font("Poppins-SemiBold.ttf", text, max_width, 81, 3)

    assert font.size < 81
    assert text_width(text, font, 3) <= max_width
    larger = load_font("Poppins-SemiBold.ttf", int(font.size) + 1)
    assert text_width(text, larger, 3) > max_width
