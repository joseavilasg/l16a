"""Terminal progress output for long renders."""

import sys
from typing import TextIO

from l16a.domain.progress import RenderProgress


def format_clock(seconds: float) -> str:
    """Return mm:ss, or h:mm:ss past one hour."""
    total = max(0, int(seconds))
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    if hours:
        return f"{hours}:{minutes:02d}:{secs:02d}"
    return f"{minutes:02d}:{secs:02d}"


def progress_line(progress: RenderProgress, total_seconds: float) -> str:
    """Return the one-line status of an encoder position."""
    parts = [f"{format_clock(progress.elapsed_seconds)} / {format_clock(total_seconds)}"]
    if total_seconds > 0:
        percent = min(100, round(progress.elapsed_seconds / total_seconds * 100))
        parts.append(f"{percent:3d}%")
    if progress.speed:
        parts.append(f"speed {progress.speed:.1f}x")
    return "  ".join(parts)


class LineProgress:
    """Draw progress on one terminal line and finish with a summary."""

    def __init__(
        self,
        total_seconds: float,
        prefix: str,
        stream: TextIO | None = None,
    ) -> None:
        """Configure the line, its total and where it is written."""
        self._total = total_seconds
        self._prefix = prefix
        self._stream = stream if stream is not None else sys.stdout
        self._drawn = 0
        self._interactive = self._stream.isatty()

    def __call__(self, progress: RenderProgress) -> None:
        """Redraw the line in place."""
        if not self._interactive:
            return
        text = f"{self._prefix}  {progress_line(progress, self._total)}"
        self._stream.write("\r" + text + " " * max(0, self._drawn - len(text)))
        self._stream.flush()
        self._drawn = len(text)

    def finish(self, summary: str) -> None:
        """Clear the line and print the closing summary."""
        if self._interactive and self._drawn:
            self._stream.write("\r" + " " * self._drawn + "\r")
        self._stream.write(summary + "\n")
        self._stream.flush()
