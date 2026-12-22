"""Run external commands with captured text output."""

import subprocess
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol


class CommandError(RuntimeError):
    """Raised when an external command exits with a non-zero status."""


@dataclass(frozen=True, slots=True)
class CommandOutput:
    """Captured result of one external command."""

    stdout: str
    stderr: str
    returncode: int


class CommandRunner(Protocol):
    """Execute an external command and capture its output."""

    def run(
        self,
        arguments: Sequence[str],
        stdin: str | None = None,
        cwd: Path | None = None,
    ) -> CommandOutput:
        """Run `arguments` in `cwd`, feeding `stdin` when given."""
        ...


class SubprocessRunner:
    """Run external processes with the standard library."""

    def run(
        self,
        arguments: Sequence[str],
        stdin: str | None = None,
        cwd: Path | None = None,
    ) -> CommandOutput:
        """Run `arguments` in `cwd` and capture stdout and stderr as text."""
        completed = subprocess.run(  # noqa: S603
            list(arguments),
            input=stdin,
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        return CommandOutput(
            stdout=completed.stdout,
            stderr=completed.stderr,
            returncode=completed.returncode,
        )


def ensure_success(output: CommandOutput, command: Sequence[str]) -> None:
    """Raise `CommandError` when `output` reports a failed command."""
    if output.returncode == 0:
        return
    detail = output.stderr.strip() or output.stdout.strip()
    program = command[0] if command else "command"
    msg = f"{program} exited with code {output.returncode}: {detail}"
    raise CommandError(msg)
