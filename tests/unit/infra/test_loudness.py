"""Tests for the loudness summary parsing."""

import pytest

from l16a.infra.ffmpeg.loudness import find_summary

SAMPLE = """\
size=N/A time=00:02:52.20 bitrate=N/A speed=22.9x
[Parsed_loudnorm_0 @ 000001c1c0023200]
{
\t"input_i" : "-9.02",
\t"input_tp" : "1.02",
\t"input_lra" : "4.20",
\t"input_thresh" : "-19.26"
}
"""


def test_find_summary_returns_the_loudness_block() -> None:
    """The block is located by its keys, not by its position in the log."""
    assert '"input_i" : "-9.02"' in find_summary(SAMPLE)


def test_find_summary_skips_an_object_without_loudness_values() -> None:
    """Another JSON object in the log does not shadow the summary."""
    stderr = '{\n  "streams" : "none"\n}\n' + SAMPLE

    assert '"input_tp" : "1.02"' in find_summary(stderr)


def test_find_summary_reports_a_missing_block() -> None:
    """No summary means ffmpeg did not run the filter."""
    with pytest.raises(ValueError, match="loudness summary"):
        find_summary("size=N/A time=00:00:01.00 bitrate=N/A speed=1x\n")
