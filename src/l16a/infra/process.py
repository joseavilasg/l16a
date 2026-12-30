"""Run external commands with captured text output."""

import subprocess
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

OutputCallback = Callable[[str], None]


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
        on_output: OutputCallback | None = None,
    ) -> CommandOutput:
        """Run `arguments` in `cwd`, feeding `stdin` when given."""
        ...


class SubprocessRunner:
    """Run external processes with the standard library."""

    def __init__(self, timeout: float | None = None) -> None:
        """Store the optional timeout applied to captured commands."""
        self._timeout = timeout

    def run(
        self,
        arguments: Sequence[str],
        stdin: str | None = None,
        cwd: Path | None = None,
        on_output: OutputCallback | None = None,
    ) -> CommandOutput:
        """Run `arguments` in `cwd` and capture stdout and stderr as text."""
        if on_output is not None:
            return self._run_streaming(arguments, stdin, cwd, on_output)
        try:
            completed = subprocess.run(  # noqa: S603
                list(arguments),
                input=stdin,
                cwd=cwd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                check=False,
                timeout=self._timeout,
            )
        except subprocess.TimeoutExpired:
            timeout = self._timeout if self._timeout is not None else 0
            message = f"command timed out after {timeout:g}s"
            return CommandOutput(stdout="", stderr=message, returncode=124)
        return CommandOutput(
            stdout=completed.stdout,
            stderr=completed.stderr,
            returncode=completed.returncode,
        )

    @staticmethod
    def _run_streaming(
        arguments: Sequence[str],
        stdin: str | None,
        cwd: Path | None,
        on_output: OutputCallback,
    ) -> CommandOutput:
        process = subprocess.Popen(  # noqa: S603
            list(arguments),
            stdin=subprocess.PIPE if stdin is not None else None,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            cwd=cwd,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        if stdin is not None and process.stdin is not None:
            process.stdin.write(stdin)
            process.stdin.close()
        captured: list[str] = []
        if process.stdout is not None:
            for raw in process.stdout:
                captured.append(raw)
                on_output(raw.rstrip("\r\n"))
        returncode = process.wait()
        return CommandOutput(stdout="".join(captured), stderr="", returncode=returncode)


def ensure_success(output: CommandOutput, command: Sequence[str]) -> None:
    """Raise `CommandError` when `output` reports a failed command."""
    if output.returncode == 0:
        return
    detail = output.stderr.strip() or output.stdout.strip()
    program = command[0] if command else "command"
    msg = f"{program} exited with code {output.returncode}: {detail}"
    raise CommandError(msg)
