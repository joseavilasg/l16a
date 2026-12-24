"""Pillow renderer for the v2 thumbnail layout."""

from pathlib import Path
from typing import Final

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

from l16a.domain.thumbnail import ThumbnailLabel, ThumbnailSpec

type Rgb = tuple[int, int, int]

BASE_WIDTH: Final = 1920
BASE_HEIGHT: Final = 1080
BAR_WIDTH: Final = 200
COVER_SIZE: Final = 700
COVER_PADDING: Final = 80
TITLE_SIZE: Final = 107
TITLE_MIN_SIZE: Final = 60
TITLE_LINE_SPACING: Final = 1.2
TITLE_SHRINK_STEP: Final = 0.94
TITLE_WEIGHT: Final = 700
LABEL_SIZE: Final = 81
LABEL_LETTER_SPACING: Final = 3
LABEL_PADDING: Final = 8
LABEL_EDGE_MARGIN: Final = 40
MIN_FONT_SIZE: Final = 10
BACKGROUND_BLUR: Final = 12
JPEG_QUALITY: Final = 95
# Text is drawn at twice the output size and reduced, so edges are averaged over
# four subpixels instead of landing on one and producing uneven coverage.
SUPERSAMPLE: Final = 2
TITLE_FONT_NAME: Final = "Quicksand-Variable.ttf"
LABEL_FONT_NAME: Final = "Poppins-SemiBold.ttf"
FONT_DIR: Final = Path(__file__).with_name("fonts")

LABEL_COLORS: Final[dict[ThumbnailLabel, tuple[Rgb, Rgb]]] = {
    ThumbnailLabel.INSTRUMENTAL: ((0, 149, 255), (255, 255, 255)),
    ThumbnailLabel.VOCALS_ONLY: ((255, 45, 140), (255, 255, 255)),
    ThumbnailLabel.ACAPELLA: ((0, 230, 118), (255, 255, 255)),
    ThumbnailLabel.DOLBY_ATMOS: ((180, 75, 210), (255, 255, 255)),
    ThumbnailLabel.DOLBY_ATMOS_MIX: ((180, 75, 210), (255, 255, 255)),
    ThumbnailLabel.DOLBY_ATMOS_STEMS: ((180, 75, 210), (255, 255, 255)),
    ThumbnailLabel.REALITY_AUDIO_MIX: ((0, 200, 83), (255, 255, 255)),
    ThumbnailLabel.REMIX: ((255, 130, 0), (255, 255, 255)),
    ThumbnailLabel.SLOWED: ((0, 180, 255), (255, 255, 255)),
    ThumbnailLabel.REVERB: ((255, 215, 0), (30, 30, 30)),
    ThumbnailLabel.EIGHT_D_AUDIO: ((235, 50, 35), (255, 255, 255)),
    ThumbnailLabel.BASS_BOOSTED: ((0, 200, 83), (255, 255, 255)),
    ThumbnailLabel.NIGHTCORE: ((255, 70, 180), (255, 255, 255)),
}


def load_font(name: str, size: int, weight: int | None = None) -> ImageFont.FreeTypeFont:
    """Load one of the bundled fonts at `size`, optionally at a variable weight."""
    font = ImageFont.truetype(str(FONT_DIR / name), size)
    if weight is not None:
        font.set_variation_by_axes([weight])
    return font


def text_width(text: str, font: ImageFont.FreeTypeFont, spacing: int = 0) -> int:
    """Return the advance width of `text`, including `spacing` between characters."""
    return round(font.getlength(text) + max(0, len(text) - 1) * spacing)


def fit_font(
    name: str,
    text: str,
    max_width: int,
    initial_size: int,
    spacing: int = 0,
) -> ImageFont.FreeTypeFont:
    """Return the largest size, at most `initial_size`, whose width fits `max_width`."""
    font = load_font(name, initial_size)
    width = text_width(text, font, spacing)
    if width <= max_width:
        return font

    size = max(MIN_FONT_SIZE, int(initial_size * max_width / width))
    font = load_font(name, size)
    while size > MIN_FONT_SIZE and text_width(text, font, spacing) > max_width:
        size -= 1
        font = load_font(name, size)
    while size < initial_size:
        larger = load_font(name, size + 1)
        if text_width(text, larger, spacing) > max_width:
            break
        size += 1
        font = larger
    return font


def wrap_words(text: str, font: ImageFont.FreeTypeFont, max_width: int) -> list[str]:
    """Break `text` into the fewest lines that fit `max_width`."""
    lines: list[str] = []
    current = ""
    for word in text.split():
        candidate = f"{current} {word}" if current else word
        if current and font.getlength(candidate) > max_width:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    return lines


def title_metrics(
    font: ImageFont.FreeTypeFont,
    lines: list[str],
) -> tuple[float, float, int]:
    """Return the ink top, ink bottom and line height of a wrapped title."""
    line_height = round(font.size * TITLE_LINE_SPACING)
    boxes = [font.getbbox(line, anchor="ls") for line in lines]
    top = min(box[1] for box in boxes)
    bottom = (len(lines) - 1) * line_height + max(box[3] for box in boxes)
    return top, bottom, line_height


def fit_title(
    title: str,
    max_width: int,
    max_height: int,
    initial_size: int,
    min_size: int,
) -> tuple[ImageFont.FreeTypeFont, list[str]]:
    """Return the largest font and its lines whose block fits the given area."""
    size = initial_size
    while True:
        font = load_font(TITLE_FONT_NAME, size, weight=TITLE_WEIGHT)
        lines = wrap_words(title, font, max_width)
        top, bottom, _ = title_metrics(font, lines)
        if bottom - top <= max_height:
            return font, lines
        if size <= min_size:
            return font, truncate_title(lines, font, max_width, max_height)
        size = max(min_size, round(size * TITLE_SHRINK_STEP))


def truncate_title(
    lines: list[str],
    font: ImageFont.FreeTypeFont,
    max_width: int,
    max_height: int,
) -> list[str]:
    """Drop trailing lines until the block fits and mark the cut with an ellipsis."""
    kept = list(lines)
    while len(kept) > 1:
        top, bottom, _ = title_metrics(font, kept)
        if bottom - top <= max_height:
            break
        kept.pop()
    if len(kept) == len(lines):
        return kept

    last = kept[-1].rstrip()
    while " " in last and font.getlength(f"{last}…") > max_width:
        last = last.rsplit(" ", 1)[0]
    kept[-1] = f"{last}…" if font.getlength(f"{last}…") <= max_width else "…"
    return kept


def centered_origin(layer: Image.Image, center: tuple[int, int]) -> tuple[int, int]:
    """Return the paste offset that aligns the middle pixel of `layer` with `center`.

    `center` is a pixel index, the one at `(size - 1) // 2` of the target box, so an
    odd-sized layer lands on an exact pixel instead of straddling two.
    """
    return (center[0] - (layer.width - 1) // 2, center[1] - (layer.height - 1) // 2)


class PillowThumbnailRenderer:
    """Render the v2 thumbnail with Pillow."""

    def render(self, spec: ThumbnailSpec, output: Path) -> None:
        """Render `spec` into `output`."""
        scale = spec.width / BASE_WIDTH * SUPERSAMPLE
        cover = self._load_cover(spec.cover)
        canvas = Image.new(
            "RGBA",
            (spec.width * SUPERSAMPLE, spec.height * SUPERSAMPLE),
            (0, 0, 0, 255),
        )

        self._draw_background(canvas, cover, scale)
        self._draw_bar(canvas, spec.label)
        self._draw_label(canvas, spec.label, scale)
        self._draw_cover(canvas, cover, scale)
        self._draw_title(canvas, spec.title, scale)

        resized: Image.Image = canvas.reduce(SUPERSAMPLE)
        self._save(resized, output)

    def _save(self, image: Image.Image, output: Path) -> None:
        suffix = output.suffix.lower()
        if suffix == ".png":
            image.convert("RGB").save(output, format="PNG")
        elif suffix in {".jpg", ".jpeg"}:
            image.convert("RGB").save(
                output,
                format="JPEG",
                quality=JPEG_QUALITY,
                subsampling=0,
            )
        else:
            msg = f"unsupported output format: {suffix or 'no extension'}"
            raise ValueError(msg)

    def _draw_background(self, canvas: Image.Image, cover: Image.Image, scale: float) -> None:
        bar_width = self._scaled(BAR_WIDTH, scale)
        visible_width = canvas.width - bar_width
        background = ImageOps.fit(
            cover,
            (visible_width, canvas.height),
            method=Image.Resampling.LANCZOS,
            centering=(0.5, 0.5),
        )
        radius = max(1, self._scaled(BACKGROUND_BLUR, scale))
        background = background.filter(ImageFilter.GaussianBlur(radius))

        gradient = Image.new("L", (visible_width, canvas.height), 0)
        gradient_draw = ImageDraw.Draw(gradient)
        for y in range(canvas.height):
            alpha = int(0.3 * (1.0 - 0.6 * y / max(1, canvas.height - 1)) * 255)
            gradient_draw.line((0, y, visible_width, y), fill=alpha)

        background = background.convert("RGBA")
        background.putalpha(gradient)

        layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        layer.paste(background, (bar_width, 0))
        canvas.alpha_composite(layer)

    def _draw_bar(self, canvas: Image.Image, label: ThumbnailLabel) -> None:
        bar_width = self._scaled(BAR_WIDTH, canvas.width / BASE_WIDTH)
        background, _ = LABEL_COLORS[label]
        ImageDraw.Draw(canvas).rectangle((0, 0, bar_width, canvas.height), fill=background)

    def _draw_label(self, canvas: Image.Image, label: ThumbnailLabel, scale: float) -> None:
        text = label.value
        _, text_color = LABEL_COLORS[label]
        spacing = max(1, self._scaled(LABEL_LETTER_SPACING, scale))
        margin = self._scaled(LABEL_EDGE_MARGIN, scale)
        font = fit_font(
            LABEL_FONT_NAME,
            text,
            canvas.height - margin,
            self._scaled(LABEL_SIZE, scale),
            spacing,
        )

        layer = self._label_layer(text, font, text_color, spacing, scale)
        layer = layer.rotate(90, expand=True, resample=Image.Resampling.BICUBIC)
        layer = self._cropped_to_ink(layer)
        bar_center = (self._scaled(BAR_WIDTH, scale) - 1) // 2
        canvas_center = (canvas.height - 1) // 2
        canvas.alpha_composite(layer, dest=centered_origin(layer, (bar_center, canvas_center)))

    def _label_layer(
        self,
        text: str,
        font: ImageFont.FreeTypeFont,
        text_color: Rgb,
        spacing: int,
        scale: float,
    ) -> Image.Image:
        width = text_width(text, font, spacing)
        ascent, descent = font.getmetrics()
        padding = self._scaled(LABEL_PADDING, scale)
        layer = Image.new(
            "RGBA", (width + padding * 2, ascent + descent + padding * 2), (0, 0, 0, 0)
        )
        draw = ImageDraw.Draw(layer)

        baseline = padding + ascent
        x = padding
        for character in text:
            draw.text((x, baseline), character, font=font, fill=(*text_color, 255), anchor="ls")
            x += round(font.getlength(character)) + spacing

        return layer

    def _draw_cover(self, canvas: Image.Image, cover: Image.Image, scale: float) -> None:
        cover_x, cover_y, cover_size = self._cover_box(canvas, scale)
        image = ImageOps.fit(
            cover,
            (cover_size, cover_size),
            method=Image.Resampling.LANCZOS,
            centering=(0.5, 0.5),
        )
        canvas.paste(image, (cover_x, cover_y))

        border = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        ImageDraw.Draw(border).rectangle(
            (cover_x, cover_y, cover_x + cover_size - 1, cover_y + cover_size - 1),
            outline=(255, 255, 255, 31),
            width=max(1, self._scaled(2, scale)),
        )
        canvas.alpha_composite(border)

    def _draw_title(self, canvas: Image.Image, title: str, scale: float) -> None:
        cover_x, _, cover_size = self._cover_box(canvas, scale)
        padding = self._scaled(COVER_PADDING, scale)
        content_x = cover_x + cover_size + padding
        content_width = max(
            self._scaled(200, scale), canvas.width - cover_x - cover_size - padding * 2
        )
        font, lines = fit_title(
            title,
            content_width,
            cover_size,
            self._scaled(TITLE_SIZE, scale),
            self._scaled(TITLE_MIN_SIZE, scale),
        )

        layer = self._title_layer(lines, font, content_width, padding)
        layer = self._cropped_to_ink(layer)
        column_center = content_x + (content_width - 1) // 2
        canvas_center = (canvas.height - 1) // 2
        canvas.alpha_composite(layer, dest=centered_origin(layer, (column_center, canvas_center)))

    def _title_layer(
        self,
        lines: list[str],
        font: ImageFont.FreeTypeFont,
        content_width: int,
        padding: int,
    ) -> Image.Image:
        top, bottom, line_height = title_metrics(font, lines)
        boxes = [font.getbbox(line, anchor="ls") for line in lines]
        layer = Image.new(
            "RGBA",
            (content_width + padding * 2, round(bottom - top) + padding * 2),
            (0, 0, 0, 0),
        )
        draw = ImageDraw.Draw(layer)
        baseline = padding - top
        for index, line in enumerate(lines):
            left, _, right, _ = boxes[index]
            draw.text(
                (round(layer.width / 2 - (left + right) / 2), baseline + index * line_height),
                line,
                font=font,
                fill=(255, 255, 255, 255),
                anchor="ls",
            )
        return layer

    def _cropped_to_ink(self, layer: Image.Image) -> Image.Image:
        ink = layer.getbbox()
        return layer.crop(ink) if ink is not None else layer

    def _cover_box(self, canvas: Image.Image, scale: float) -> tuple[int, int, int]:
        cover_size = self._scaled(COVER_SIZE, scale)
        gap = (canvas.height - cover_size) // 2
        return self._scaled(BAR_WIDTH, scale) + gap, gap, cover_size

    def _load_cover(self, path: Path) -> Image.Image:
        with Image.open(path) as source:
            return source.convert("RGB")

    def _scaled(self, value: float, scale: float) -> int:
        return max(1, round(value * scale))
