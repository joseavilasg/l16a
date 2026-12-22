"""Shared ffmpeg process helpers."""

import subprocess
import tempfile
import time
from pathlib import Path
from typing import Final

from l16a.domain.progress import ProgressCallback, RenderProgress

FFMPEG: Final = "ffmpeg"
PROGRESS_INTERVAL: Final = 1.0


class FfmpegError(RuntimeError):
    """Raised when ffmpeg exits with a non-zero status."""


def run(arguments: list[str]) -> str:
    """Run ffmpeg with `arguments` and return its stderr."""
    completed = subprocess.run(  # noqa: S603
        [FFMPEG, *arguments],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if completed.returncode != 0:
        _raise_failure(completed.returncode, completed.stderr)
    return completed.stderr


def run_with_progress(arguments: list[str], on_progress: ProgressCallback) -> str:
    """Run ffmpeg, reporting the encoder position at most once per second."""
    with tempfile.TemporaryFile(mode="w+", encoding="utf-8", errors="replace") as errors:
        process = subprocess.Popen(  # noqa: S603
            [FFMPEG, "-progress", "pipe:1", "-nostats", *arguments],
            stdout=subprocess.PIPE,
            stderr=errors,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        _follow_progress(process, on_progress)
        exit_code = process.wait()
        errors.seek(0)
        stderr = errors.read()

    if exit_code != 0:
        _raise_failure(exit_code, stderr)
    return stderr


def _follow_progress(process: subprocess.Popen[str], on_progress: ProgressCallback) -> None:
    if process.stdout is None:
        return

    speed: float | None = None
    last_emit = 0.0
    for line in process.stdout:
        key, _, value = line.strip().partition("=")
        if key == "speed":
            speed = _as_float(value.removesuffix("x"))
        elif key == "out_time_us" and value.isdigit():
            elapsed = int(value) / 1_000_000
            now = time.monotonic()
            if now - last_emit >= PROGRESS_INTERVAL:
                on_progress(RenderProgress(elapsed_seconds=elapsed, speed=speed))
                last_emit = now


def _as_float(value: str) -> float | None:
    try:
        return float(value)
    except ValueError:
        return None


def _raise_failure(exit_code: int, stderr: str) -> None:
    msg = f"ffmpeg failed with exit code {exit_code}:\n{stderr}"
    raise FfmpegError(msg)


def path_argument(path: Path) -> str:
    """Return `path` in the form ffmpeg expects on this platform."""
    return str(path)
