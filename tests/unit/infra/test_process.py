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
