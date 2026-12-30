from __future__ import annotations

import sys

from l16a.infra.process import SubprocessRunner


def test_subprocess_runner_streams_lines_and_keeps_output() -> None:
    """Lines are forwarded while running and the captured result stays complete."""
    lines: list[str] = []
    script = "print('first'); print('second')"

    result = SubprocessRunner().run(
        [sys.executable, "-c", script],
        on_output=lines.append,
    )

    assert result.returncode == 0
    assert lines == ["first", "second"]
    assert "first" in result.stdout
    assert "second" in result.stdout


def test_subprocess_runner_times_out_captured_commands() -> None:
    """A captured command that exceeds the timeout fails with a timeout status."""
    result = SubprocessRunner(timeout=0.05).run(
        [sys.executable, "-c", "import time; time.sleep(2)"],
    )

    assert result.returncode == 124
    assert "timed out" in result.stderr
    assert result.stdout == ""
