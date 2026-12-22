"""Duration probing through ffprobe."""

import subprocess
from pathlib import Path
from typing import Final

FFPROBE: Final = "ffprobe"


class FfprobeMediaProbe:
    """Read the container duration with ffprobe."""

    def duration(self, audio: Path) -> float:
        """Return the duration of `audio` in seconds."""
        completed = subprocess.run(  # noqa: S603
            [
                FFPROBE,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(audio),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if completed.returncode != 0:
            return 0.0
        try:
            return float(completed.stdout.strip())
        except ValueError:
            return 0.0
