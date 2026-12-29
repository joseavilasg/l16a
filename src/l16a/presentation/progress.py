"""Terminal progress output for long renders."""

import sys
from pathlib import Path
from typing import TextIO

from l16a.domain.progress import RenderProgress
from l16a.domain.render import RenderResult
from l16a.domain.workspace import SourceRole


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


def render_summary(result: RenderResult) -> str:
    """Return the closing line for one render."""
    size_mb = result.output.stat().st_size / 1_000_000
    line = f"Done: {result.output.name} | {size_mb:.1f} MB | gain {result.gain_db:+.2f} dB"
    if result.measured is not None:
        line += f" | measured {result.measured.integrated_lufs:+.2f} LUFS"
    return line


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


class BuildProgress:
    """Print a header line per version and a progress line per video."""

    def __init__(self, stream: TextIO | None = None) -> None:
        """Configure where the output is written."""
        self._stream = stream if stream is not None else sys.stdout
        self._line: LineProgress | None = None

    def version_started(self, name: str, duration_seconds: float) -> None:
        """Print the file name above its progress line."""
        self._stream.write(name + "\n")
        self._stream.flush()
        self._line = LineProgress(duration_seconds, "Encoding", self._stream)

    def progress(self, progress: RenderProgress) -> None:
        """Redraw the line for the current video."""
        if self._line is not None:
            self._line(progress)

    def version_finished(self, result: RenderResult) -> None:
        """Close the line with the summary of the rendered video."""
        if self._line is not None:
            self._line.finish(render_summary(result))
            self._line = None


class TransferProgress:
    """Show rclone statistics on one rewritten terminal line."""

    def __init__(self, prefix: str, stream: TextIO | None = None) -> None:
        """Configure the line prefix and where it is written."""
        self._prefix = prefix
        self._stream = stream if stream is not None else sys.stdout
        self._drawn = 0
        self._interactive = self._stream.isatty()

    def __call__(self, line: str) -> None:
        """Redraw the progress line from one rclone statistics line."""
        if not self._interactive:
            return
        text = f"{self._prefix}  {line}"
        self._stream.write("\r" + text + " " * max(0, self._drawn - len(text)))
        self._stream.flush()
        self._drawn = len(text)

    def finish(self, summary: str) -> None:
        """Clear the progress line and print the closing summary."""
        if self._interactive and self._drawn:
            self._stream.write("\r" + " " * self._drawn + "\r")
        self._stream.write(summary + "\n")
        self._stream.flush()


class AcquireProgress:
    """Print one line when a download starts and another when it finishes."""

    def __init__(self, stream: TextIO | None = None) -> None:
        """Configure where the output is written."""
        self._stream = stream if stream is not None else sys.stdout

    def file_started(self, audiost_project: str, role: SourceRole) -> None:
        """Print the audiost project and role that are about to download."""
        self._stream.write(f"Fetching {audiost_project} [{role.value}]\n")
        self._stream.flush()

    def file_finished(self, role: SourceRole, path: Path) -> None:
        """Print the path written for the downloaded role."""
        self._stream.write(f"Done [{role.value}]: {path}\n")
        self._stream.flush()

    def file_reused(self, audiost_project: str, role: SourceRole, path: Path) -> None:
        """Print the existing source file reused for the audiost project and role."""
        self._stream.write(f"Found existing {audiost_project} [{role.value}]: {path}\n")
        self._stream.flush()
