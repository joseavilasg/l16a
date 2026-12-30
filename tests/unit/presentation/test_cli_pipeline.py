"""Tests for the prepare, push, separate and pull CLI commands."""

from collections.abc import Callable
from pathlib import Path

import pytest
from typer.testing import CliRunner

from l16a.application.use_cases.acquire_workspace import AcquireResult
from l16a.application.use_cases.prepare_sources import PrepareResult
from l16a.application.use_cases.pull_workspace import PullResult
from l16a.domain.workspace import Track, TrackSource, TrackSources, Workspace
from l16a.infra.database import create_session_factory
from l16a.infra.settings import Settings
from l16a.infra.workspace_repository import SqlAlchemyWorkspaceRepository
from l16a.presentation import cli

CONFIG = """\
[paths]
audiost_input = 'audiost_input'
audiost_output = 'audiost_output'
audiost_root = 'audiost'
audiost_python = 'python.exe'

[audiost]
models = ['ModelA', 'ModelB']

[rclone]
remote = 'teldriveovh:audiost'
"""


ALBUM = "always-lalisa"


def _workspace(tmp_path: Path) -> str:
    folder = tmp_path / "in" / ALBUM
    folder.mkdir(parents=True)
    cover = folder / "cover.jpg"
    cover.write_bytes(b"")
    repository = SqlAlchemyWorkspaceRepository(
        create_session_factory(Path("l16a.db")),
        Path("in"),
    )
    repository.create(ALBUM, "Always Lalisa")
    repository.save(
        ALBUM,
        Workspace(
            name="Always Lalisa",
            tracks=(
                Track(
                    number=1,
                    title="Leave With Me",
                    artist="LISA",
                    album="Always Lalisa",
                    year=2026,
                    cover=cover,
                    audiost_project="01. LISA - Leave With Me",
                    sources=TrackSources(studio=TrackSource(provider="tidal", id="580085478")),
                ),
            ),
        ),
    )
    (tmp_path / "l16a.toml").write_text(CONFIG, encoding="utf-8")
    return ALBUM


def _install(monkeypatch: pytest.MonkeyPatch, name: str, use_case: object) -> None:
    def builder(_settings: Settings) -> object:
        return use_case

    monkeypatch.setattr(cli, name, builder)


class FakePrepare:
    def __init__(self) -> None:
        self.calls: list[tuple[Workspace, int | None, bool]] = []

    def execute(
        self,
        workspace: Workspace,
        track: int | None = None,
        *,
        force: bool = False,
        on_output: Callable[[str], None] | None = None,
    ) -> PrepareResult:
        if on_output is not None:
            on_output("audiost preparation line")
        self.calls.append((workspace, track, force))
        return PrepareResult(prepared=("01. LISA - Leave With Me",), skipped=("other",))


class FakePush:
    def __init__(self) -> None:
        self.calls: list[tuple[Workspace, int | None]] = []

    def execute(
        self,
        workspace: Workspace,
        track: int | None = None,
        on_stats: object = None,
    ) -> tuple[str, ...]:
        self.calls.append((workspace, track))
        if callable(on_stats):
            on_stats("10 MiB / 50 MiB, 20%, 1 MiB/s")
        return ("01. LISA - Leave With Me",)


class FakeSeparate:
    def __init__(self) -> None:
        self.calls: list[tuple[Workspace, int | None, tuple[str, ...]]] = []

    def execute(
        self,
        workspace: Workspace,
        track: int | None = None,
        models: tuple[str, ...] | None = None,
        on_log: object = None,
    ) -> tuple[str, ...]:
        self.calls.append((workspace, track, tuple(models or ())))
        if callable(on_log):
            on_log("remote log line\n")
        return ("01. LISA - Leave With Me",)


class FakePull:
    def __init__(self) -> None:
        self.calls: list[tuple[Workspace, int | None, str | None]] = []

    def execute(
        self,
        workspace: Workspace,
        track: int | None = None,
        model: str | None = None,
        on_stats: object = None,
    ) -> PullResult:
        self.calls.append((workspace, track, model))
        _ = on_stats
        return PullResult(audiost_projects=("01. LISA - Leave With Me",), files=3)


def test_prepare_command_runs_and_reports(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Prepare passes the track and force flags and reports skipped projects."""
    monkeypatch.chdir(tmp_path)
    manifest = _workspace(tmp_path)
    use_case = FakePrepare()
    _install(monkeypatch, "build_prepare_use_case", use_case)

    _ = manifest
    result = CliRunner().invoke(
        cli.app,
        ["prepare", ALBUM, "--track", "1", "--force"],
    )

    assert result.exit_code == 0, result.output
    assert use_case.calls[0][1:] == (1, True)
    assert "Prepared: 01. LISA - Leave With Me" in result.output
    assert "Skipped (no Dolby or 360RA source): other" in result.output
    assert "  audiost preparation line" in result.output
    assert "Done: 1 audiost project(s)" in result.output


def test_push_command_streams_stats_and_finishes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Push reports the final count and accepts the tracked project."""
    monkeypatch.chdir(tmp_path)
    manifest = _workspace(tmp_path)
    use_case = FakePush()
    _install(monkeypatch, "build_push_use_case", use_case)

    _ = manifest
    result = CliRunner().invoke(cli.app, ["push", ALBUM])

    assert result.exit_code == 0, result.output
    assert use_case.calls[0][1] is None
    assert "Done: 1 audiost project(s) pushed" in result.output


def test_separate_command_prints_the_remote_log(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Separate parses the model list and prints the streamed log."""
    monkeypatch.chdir(tmp_path)
    manifest = _workspace(tmp_path)
    use_case = FakeSeparate()
    _install(monkeypatch, "build_separate_use_case", use_case)

    _ = manifest
    result = CliRunner().invoke(
        cli.app,
        ["separate", ALBUM, "--models", "ModelA, ModelB"],
    )

    assert result.exit_code == 0, result.output
    assert use_case.calls[0][2] == ("ModelA", "ModelB")
    assert "remote log line" in result.output
    assert "Done: 1 audiost project(s) separated" in result.output


def test_pull_command_reports_files_and_errors(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Pull passes the model filter and reports the final file count."""
    monkeypatch.chdir(tmp_path)
    manifest = _workspace(tmp_path)
    use_case = FakePull()
    _install(monkeypatch, "build_pull_use_case", use_case)

    _ = manifest
    result = CliRunner().invoke(
        cli.app,
        ["pull", ALBUM, "--model", "ModelA"],
    )

    assert result.exit_code == 0, result.output
    assert use_case.calls[0][2] == "ModelA"
    assert "Done: 3 file(s)" in result.output


def test_pull_command_reports_use_case_errors(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """A pull error exits with code 1 and prints the message."""

    class FailingPull(FakePull):
        def execute(
            self,
            workspace: Workspace,
            track: int | None = None,
            model: str | None = None,
            on_stats: object = None,
        ) -> PullResult:
            _ = (workspace, track, model, on_stats)
            msg = "no separated output found"
            raise FileNotFoundError(msg)

    monkeypatch.chdir(tmp_path)
    manifest = _workspace(tmp_path)
    _install(monkeypatch, "build_pull_use_case", FailingPull())

    _ = manifest
    result = CliRunner().invoke(cli.app, ["pull", ALBUM])

    assert result.exit_code == 1
    assert "no separated output found" in result.output


class FakeAcquire:
    def __init__(self, order: list[str]) -> None:
        self.order = order

    def execute(
        self,
        workspace: Workspace,
        workspace_slug: str,
        input_dir: Path,
        observer: object = None,
    ) -> AcquireResult:
        _ = (workspace, workspace_slug, input_dir, observer)
        self.order.append("acquire")
        return AcquireResult(files=(), skipped=())


def test_run_executes_the_pipeline_stages_in_order(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Run chains acquire, prepare, push, separate and pull."""
    monkeypatch.chdir(tmp_path)
    manifest = _workspace(tmp_path)
    order: list[str] = []

    class OrderedPrepare(FakePrepare):
        def execute(
            self,
            workspace: Workspace,
            track: int | None = None,
            *,
            force: bool = False,
            on_output: Callable[[str], None] | None = None,
        ) -> PrepareResult:
            _ = (workspace, track, force, on_output)
            order.append("prepare")
            return PrepareResult(prepared=("01. LISA - Leave With Me",), skipped=())

    class OrderedPush(FakePush):
        def execute(
            self,
            workspace: Workspace,
            track: int | None = None,
            on_stats: object = None,
        ) -> tuple[str, ...]:
            _ = (workspace, track, on_stats)
            order.append("push")
            return ("01. LISA - Leave With Me",)

    class OrderedSeparate(FakeSeparate):
        def execute(
            self,
            workspace: Workspace,
            track: int | None = None,
            models: tuple[str, ...] | None = None,
            on_log: object = None,
        ) -> tuple[str, ...]:
            _ = (workspace, track, models, on_log)
            order.append("separate")
            return ("01. LISA - Leave With Me",)

    class OrderedPull(FakePull):
        def execute(
            self,
            workspace: Workspace,
            track: int | None = None,
            model: str | None = None,
            on_stats: object = None,
        ) -> PullResult:
            _ = (workspace, track, model, on_stats)
            order.append("pull")
            return PullResult(audiost_projects=("01. LISA - Leave With Me",), files=2)

    _install(monkeypatch, "build_acquire_use_case", FakeAcquire(order))
    _install(monkeypatch, "build_prepare_use_case", OrderedPrepare())
    _install(monkeypatch, "build_push_use_case", OrderedPush())
    _install(monkeypatch, "build_separate_use_case", OrderedSeparate())
    _install(monkeypatch, "build_pull_use_case", OrderedPull())

    _ = manifest
    result = CliRunner().invoke(cli.app, ["run", ALBUM])

    assert result.exit_code == 0, result.output
    assert order == ["acquire", "prepare", "push", "separate", "pull"]
    assert "Done: 2 file(s)" in result.output
