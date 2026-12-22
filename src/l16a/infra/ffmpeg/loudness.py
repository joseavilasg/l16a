"""Loudness measurement through ffmpeg's loudnorm filter."""

import json
from pathlib import Path
from typing import Final, cast

from l16a.domain.render import Loudness
from l16a.infra.ffmpeg.runner import path_argument, run

SUMMARY_KEYS: Final = ("input_i", "input_tp")


class FfmpegLoudnessAnalyzer:
    """Measure integrated loudness and true peak with `loudnorm`."""

    def __init__(self, target_lufs: float = -14.0, true_peak_db: float = -1.0) -> None:
        """Configure the measurement targets `loudnorm` needs."""
        self._target_lufs = target_lufs
        self._true_peak_db = true_peak_db

    def measure(self, audio: Path) -> Loudness:
        """Return the integrated loudness and true peak of `audio`."""
        filter_graph = f"loudnorm=I={self._target_lufs}:TP={self._true_peak_db}:print_format=json"
        stderr = run(
            [
                "-hide_banner",
                "-nostats",
                "-i",
                path_argument(audio),
                "-af",
                filter_graph,
                "-f",
                "null",
                "-",
            ]
        )

        summary = cast(dict[str, str], json.loads(find_summary(stderr)))
        return Loudness(
            integrated_lufs=float(summary["input_i"]),
            true_peak_db=float(summary["input_tp"]),
        )


def find_summary(stderr: str) -> str:
    """Return the last JSON object in `stderr` that holds the loudness values."""
    lines = stderr.splitlines()
    for start in range(len(lines) - 1, -1, -1):
        if lines[start].strip() != "{":
            continue
        for end in range(start + 1, len(lines)):
            if lines[end].strip() != "}":
                continue
            block = "\n".join(lines[start : end + 1])
            if all(key in block for key in SUMMARY_KEYS):
                return block
            break
    msg = "ffmpeg did not report a loudness summary"
    raise ValueError(msg)
