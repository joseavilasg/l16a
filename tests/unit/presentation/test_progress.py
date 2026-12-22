"""Tests for the terminal progress line."""

import io

from l16a.domain.progress import RenderProgress
from l16a.presentation.progress import LineProgress, format_clock, progress_line


def test_format_clock_keeps_minutes_below_an_hour() -> None:
    """Short tracks read as mm:ss."""
    assert format_clock(0) == "00:00"
    assert format_clock(175.4) == "02:55"


def test_format_clock_adds_the_hour_past_sixty_minutes() -> None:
    """Long material keeps the hours separate."""
    assert format_clock(3_725) == "1:02:05"


def test_progress_line_carries_position_percentage_and_speed() -> None:
    """The line stays one line whatever the encoder reports."""
    progress = RenderProgress(elapsed_seconds=72, speed=1.5)

    assert progress_line(progress, 175) == "01:12 / 02:55   41%  speed 1.5x"


def test_progress_line_without_a_total_omits_the_percentage() -> None:
    """An unknown duration leaves only the position."""
    progress = RenderProgress(elapsed_seconds=5, speed=None)

    assert progress_line(progress, 0) == "00:05 / 00:00"


class _Terminal(io.StringIO):
    """A stream that claims to be an interactive terminal."""

    def isatty(self) -> bool:
        """Report a terminal so the line is redrawn in place."""
        return True


def test_line_progress_draws_nothing_when_the_output_is_not_a_terminal() -> None:
    """A redirected stream receives only the summary."""
    stream = io.StringIO()

    progress = LineProgress(175, "Encoding", stream)
    progress(RenderProgress(elapsed_seconds=72, speed=1.5))
    progress.finish("Done")

    assert stream.getvalue() == "Done\n"


def test_line_progress_redraws_the_same_line_on_a_terminal() -> None:
    """Each report returns to the start of the line instead of appending."""
    stream = _Terminal()
    progress = LineProgress(175, "Encoding", stream)

    progress(RenderProgress(elapsed_seconds=72, speed=1.5))
    progress(RenderProgress(elapsed_seconds=100, speed=1.5))
    progress.finish("Done")

    value = stream.getvalue()
    assert value.count("\r") == 4
    assert "Encoding  01:12 / 02:55   41%  speed 1.5x" in value
    assert "Encoding  01:40 / 02:55   57%  speed 1.5x" in value
    assert value.endswith("Done\n")
