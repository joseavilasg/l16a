"""Tests for the local audiost Dolby preparation adapter."""

from collections.abc import Callable, Sequence
from pathlib import Path

import pytest

from l16a.infra.audiost import LocalAudiostPreparer
from l16a.infra.process import CommandError, CommandOutput


class FakeRunner:
    """Record commands and return a configured result."""

    def __init__(self, returncode: int = 0) -> None:
        self.returncode = returncode
        self.calls: list[tuple[list[str], Path | None]] = []

    def run(
        self,
        arguments: Sequence[str],
        stdin: str | None = None,
        cwd: Path | None = None,
        on_output: Callable[[str], None] | None = None,
    ) -> CommandOutput:
        _ = stdin
        self.calls.append((list(arguments), cwd))
        if on_output is not None:
            on_output("audiost line")
        return CommandOutput(stdout="", stderr="boom", returncode=self.returncode)


def _preparer(tmp_path: Path, runner: FakeRunner) -> LocalAudiostPreparer:
    root = tmp_path / "audiost"
    root.mkdir()
    (root / "index.py").write_text("", encoding="utf-8")
    python = tmp_path / "python.exe"
    python.write_bytes(b"")
    return LocalAudiostPreparer(root, python, runner)


def test_prepare_runs_audiost_with_dolby_generation_only(tmp_path: Path) -> None:
    """The adapter invokes the local audiost index inside its checkout."""
    runner = FakeRunner()
    root = tmp_path / "audiost"
    preparer = _preparer(tmp_path, runner)

    preparer.prepare_dolby("01. LISA - Leave With Me")

    arguments, cwd = runner.calls[0]
    assert arguments == [
        str(tmp_path / "python.exe"),
        "index.py",
        "--project",
        "01. LISA - Leave With Me",
        "--dolby-generation-only",
    ]
    assert cwd == root


def test_prepare_passes_force_atmos_when_requested(tmp_path: Path) -> None:
    """Force adds the audiost flag that regenerates the Dolby artifacts."""
    runner = FakeRunner()
    preparer = _preparer(tmp_path, runner)

    preparer.prepare_dolby("project", force=True)

    assert runner.calls[0][0][-1] == "--force-atmos"


def test_prepare_requires_the_audiost_checkout(tmp_path: Path) -> None:
    """A missing index.py is reported before running anything."""
    runner = FakeRunner()
    root = tmp_path / "audiost"
    root.mkdir()
    preparer = LocalAudiostPreparer(root, tmp_path / "python.exe", runner)

    with pytest.raises(FileNotFoundError, match=r"index\.py"):
        preparer.prepare_dolby("project")


def test_prepare_propagates_audiost_failures(tmp_path: Path) -> None:
    """A non-zero audiost exit becomes a CommandError."""
    runner = FakeRunner(returncode=1)
    preparer = _preparer(tmp_path, runner)

    with pytest.raises(CommandError, match="boom"):
        preparer.prepare_dolby("project")


def test_prepare_forwards_audiost_output_lines(tmp_path: Path) -> None:
    """The adapter passes the streaming callback to the process runner."""
    runner = FakeRunner()
    preparer = _preparer(tmp_path, runner)
    lines: list[str] = []

    preparer.prepare_360ra("project", on_output=lines.append)

    assert lines == ["audiost line"]


def test_prepare_360ra_runs_audiost_with_360ra_generation_only(tmp_path: Path) -> None:
    """The 360RA preparation uses the standalone generation flag."""
    runner = FakeRunner()
    preparer = _preparer(tmp_path, runner)

    preparer.prepare_360ra("01. LISA - Leave With Me")

    arguments, cwd = runner.calls[0]
    assert arguments == [
        str(tmp_path / "python.exe"),
        "index.py",
        "--project",
        "01. LISA - Leave With Me",
        "--360ra-generation-only",
    ]
    assert cwd == tmp_path / "audiost"
