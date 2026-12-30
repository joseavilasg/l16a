"""Tests for the match and acquire CLI commands."""

from pathlib import Path

import pytest
from typer.testing import CliRunner

from l16a.application.use_cases.acquire_workspace import AcquireResult
from l16a.domain.match import (
    MatchCandidate,
    MatchReport,
    MatchResolution,
    MatchStatus,
    ProviderReport,
    ProviderState,
    TrackMatch,
)
from l16a.domain.workspace import Track, TrackSource, TrackSources, Workspace
from l16a.infra.database import create_session_factory
from l16a.infra.settings import Settings
from l16a.infra.workspace_repository import SqlAlchemyWorkspaceRepository
from l16a.presentation import cli

WORKSPACE = "christmas-came-early"


def _workspace(tmp_path: Path) -> str:
    folder = tmp_path / "in" / WORKSPACE
    folder.mkdir(parents=True, exist_ok=True)
    cover = folder / "cover.jpg"
    cover.write_bytes(b"")
    repository = SqlAlchemyWorkspaceRepository(
        create_session_factory(Path("l16a.db")),
        Path("in"),
    )
    repository.create(WORKSPACE, "Christmas Came Early")
    repository.save(
        WORKSPACE,
        Workspace(
            name="Christmas Came Early",
            tracks=(
                Track(
                    number=1,
                    title="Christmas Came Early",
                    artist="LISA",
                    album="Christmas Came Early",
                    year=2026,
                    cover=cover,
                    audiost_project="01. LISA - Christmas Came Early",
                    sources=TrackSources(studio=TrackSource(provider="tidal", id="584791181")),
                ),
            ),
        ),
    )
    return WORKSPACE


class FakeMatchUseCase:
    """Record the match arguments and return a fixed report."""

    def __init__(self, report: MatchReport, error: str | None = None) -> None:
        self.report = report
        self.error = error
        self.calls: list[tuple[Workspace, str, tuple[str, ...], bool]] = []

    def execute(
        self,
        workspace: Workspace,
        workspace_slug: str,
        providers: tuple[str, ...],
        *,
        force: bool = False,
    ) -> MatchReport:
        self.calls.append((workspace, workspace_slug, providers, force))
        if self.error is not None:
            msg = self.error
            raise RuntimeError(msg)
        return self.report


class FakeAcquireUseCase:
    """Record the acquire arguments and return a fixed result."""

    def __init__(self, result: AcquireResult | None = None, error: str | None = None) -> None:
        self.result = result if result is not None else AcquireResult(files=(), skipped=())
        self.error = error
        self.calls: list[tuple[Workspace, str, Path]] = []

    def execute(
        self,
        workspace: Workspace,
        workspace_slug: str,
        input_dir: Path,
        _observer: object = None,
    ) -> AcquireResult:
        self.calls.append((workspace, workspace_slug, input_dir))
        if self.error is not None:
            raise RuntimeError(self.error)
        return self.result


def _report() -> MatchReport:
    return MatchReport(
        providers=(
            ProviderReport(name="tidal", state=ProviderState.READY),
            ProviderReport(
                name="qobuz",
                state=ProviderState.UNAVAILABLE,
                reason="qobuz login failed",
            ),
        ),
        tracks=(
            TrackMatch(
                number=1,
                title="Christmas Came Early",
                studio=MatchResolution(
                    status=MatchStatus.MATCHED,
                    provider="tidal",
                    id="584791181",
                    quality="FLAC 48 kHz 24-bit",
                ),
                atmos=MatchResolution(status=MatchStatus.MISSING),
                sony_360ra=MatchResolution(
                    status=MatchStatus.MATCHED,
                    provider="amazon",
                    id="B0HTGSD8FG",
                    quality="360RA",
                ),
            ),
            TrackMatch(
                number=2,
                title="Leave With Me",
                studio=MatchResolution(
                    status=MatchStatus.AMBIGUOUS,
                    candidates=(
                        MatchCandidate(
                            provider="tidal",
                            id="1",
                            title="Leave With Me",
                            album="Always Lalisa",
                            quality="FLAC 48 kHz 24-bit",
                        ),
                        MatchCandidate(
                            provider="tidal",
                            id="2",
                            title="Leave With Me",
                            album="Single",
                        ),
                    ),
                ),
                atmos=MatchResolution(
                    status=MatchStatus.MATCHED,
                    provider="tidal",
                    id="580391882",
                    quality="Dolby Atmos",
                ),
            ),
        ),
    )


def _install_match(monkeypatch: pytest.MonkeyPatch, use_case: object) -> None:
    def builder(_settings: Settings) -> object:
        return use_case

    monkeypatch.setattr(cli, "build_match_use_case", builder)


def _install_acquire(monkeypatch: pytest.MonkeyPatch, use_case: object) -> None:
    def builder(_settings: Settings) -> object:
        return use_case

    monkeypatch.setattr(cli, "build_acquire_use_case", builder)


def test_match_command_prints_report_and_passes_providers(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """The CLI normalizes providers, calls the use case and prints every outcome."""
    monkeypatch.chdir(tmp_path)
    workspace_slug = _workspace(tmp_path)
    use_case = FakeMatchUseCase(_report())
    _install_match(monkeypatch, use_case)

    result = CliRunner().invoke(
        cli.app,
        ["match", WORKSPACE, "--providers", "Tidal, QOBUZ,", "--force"],
    )

    assert result.exit_code == 0, result.output
    assert len(use_case.calls) == 1
    workspace, slug_arg, providers, force = use_case.calls[0]
    assert workspace.tracks[0].artist == "LISA"
    assert slug_arg == workspace_slug
    assert providers == ("tidal", "qobuz")
    assert force is True
    assert "tidal: ready" in result.output
    assert "qobuz: unavailable (qobuz login failed)" in result.output
    assert "studio  matched    tidal 584791181  FLAC 48 kHz 24-bit" in result.output
    assert "atmos   missing" in result.output
    assert "360ra   matched    amazon B0HTGSD8FG  360RA" in result.output
    assert "studio  ambiguous (2 candidates)" in result.output
    assert "tidal 1  Leave With Me [Always Lalisa]" in result.output
    assert "atmos   matched    tidal 580391882  Dolby Atmos" in result.output
    assert "360ra   missing" in result.output
    assert f"Workspace updated: {workspace_slug}" in result.output


def test_match_command_defaults_to_tidal_qobuz_and_amazon(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """The default provider list includes Amazon so 360RA resolves."""
    monkeypatch.chdir(tmp_path)
    _workspace(tmp_path)
    use_case = FakeMatchUseCase(_report())
    _install_match(monkeypatch, use_case)

    result = CliRunner().invoke(cli.app, ["match", WORKSPACE])

    assert result.exit_code == 0, result.output
    assert use_case.calls[0][2] == ("tidal", "qobuz", "amazon")


def test_match_command_rejects_an_empty_provider_list(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """An empty --providers value is a usage error."""
    monkeypatch.chdir(tmp_path)
    _workspace(tmp_path)
    use_case = FakeMatchUseCase(_report())
    _install_match(monkeypatch, use_case)

    result = CliRunner().invoke(
        cli.app,
        ["match", WORKSPACE, "--providers", " , "],
    )

    assert result.exit_code == 1
    assert "no providers given" in result.output
    assert use_case.calls == []


def test_match_command_reports_use_case_errors(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """A matcher failure exits with code 1 and prints the message."""
    monkeypatch.chdir(tmp_path)
    _workspace(tmp_path)

    failing = FakeMatchUseCase(_report(), error="gomusic exited with code 1: boom")
    _install_match(monkeypatch, failing)

    result = CliRunner().invoke(cli.app, ["match", WORKSPACE])

    assert result.exit_code == 1
    assert "gomusic exited with code 1: boom" in result.output


def test_match_command_rejects_an_invalid_workspace_name(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Workspace names cannot contain path separators or traversal components."""
    monkeypatch.chdir(tmp_path)
    use_case = FakeMatchUseCase(_report())
    _install_match(monkeypatch, use_case)

    result = CliRunner().invoke(cli.app, ["match", "../outside"])

    assert result.exit_code == 1
    assert "invalid workspace name" in result.output
    assert use_case.calls == []


def test_match_command_reports_a_missing_workspace(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """A missing workspace is reported before matching."""
    monkeypatch.chdir(tmp_path)
    use_case = FakeMatchUseCase(_report())
    _install_match(monkeypatch, use_case)

    result = CliRunner().invoke(cli.app, ["match", WORKSPACE])

    assert result.exit_code == 1
    assert "workspace not found" in result.output
    assert use_case.calls == []


def test_match_command_rejects_invalid_workspace_metadata(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Workspace validation errors are shown without running the matcher."""
    monkeypatch.chdir(tmp_path)
    _workspace(tmp_path)
    (tmp_path / "in" / WORKSPACE / "cover.jpg").unlink()
    use_case = FakeMatchUseCase(_report())
    _install_match(monkeypatch, use_case)

    result = CliRunner().invoke(cli.app, ["match", WORKSPACE])

    assert result.exit_code == 1
    assert "cover file not found" in result.output
    assert use_case.calls == []


def test_acquire_command_uses_the_input_option(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """The audiost project and sources are handed to the acquisition use case."""
    monkeypatch.chdir(tmp_path)
    workspace_slug = _workspace(tmp_path)
    use_case = FakeAcquireUseCase(
        AcquireResult(
            files=(),
            skipped=(2,),
        )
    )
    _install_acquire(monkeypatch, use_case)
    input_dir = tmp_path / "input"

    result = CliRunner().invoke(
        cli.app,
        ["acquire", WORKSPACE, "--input", str(input_dir)],
    )

    assert result.exit_code == 0, result.output
    assert len(use_case.calls) == 1
    workspace, slug_arg, root = use_case.calls[0]
    assert workspace.tracks[0].audiost_project == "01. LISA - Christmas Came Early"
    assert slug_arg == workspace_slug
    assert root == input_dir
    assert "Track 02: no resolved sources; skipped" in result.output
    assert "Done: 0 files" in result.output


def test_acquire_command_reads_the_input_directory_from_the_config_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """paths.audiost_input in l16a.toml supplies the default input directory."""
    monkeypatch.chdir(tmp_path)
    _workspace(tmp_path)
    input_dir = tmp_path / "from-config"
    toml_path = input_dir.as_posix()
    (tmp_path / "l16a.toml").write_text(
        f"[paths]\naudiost_input = {toml_path!r}\n",
        encoding="utf-8",
    )
    use_case = FakeAcquireUseCase()
    _install_acquire(monkeypatch, use_case)

    result = CliRunner().invoke(cli.app, ["acquire", WORKSPACE])

    assert result.exit_code == 0, result.output
    assert use_case.calls[0][2] == input_dir


def test_acquire_command_requires_an_input_directory(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Without --input or the environment variable the command explains the fix."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("L16A_PATHS__AUDIOST_INPUT", raising=False)
    _workspace(tmp_path)
    use_case = FakeAcquireUseCase()
    _install_acquire(monkeypatch, use_case)

    result = CliRunner().invoke(cli.app, ["acquire", WORKSPACE])

    assert result.exit_code == 1
    assert "paths.audiost_input in l16a.toml" in result.output
    assert use_case.calls == []


def test_acquire_command_reports_use_case_errors(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """A download failure exits with code 1 and prints the message."""
    monkeypatch.chdir(tmp_path)
    _workspace(tmp_path)
    use_case = FakeAcquireUseCase(error="download failed")
    _install_acquire(monkeypatch, use_case)

    result = CliRunner().invoke(
        cli.app,
        ["acquire", WORKSPACE, "--input", str(tmp_path / "input")],
    )

    assert result.exit_code == 1
    assert "download failed" in result.output
