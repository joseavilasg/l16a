"""Tests for the gomusic matcher and downloader adapters."""

import json
from collections.abc import Callable, Sequence
from pathlib import Path

import pytest

from l16a.application.ports.audio_downloader import DownloadRequest
from l16a.domain.match import MatchStatus, ProviderState
from l16a.domain.workspace import Track, Workspace
from l16a.infra.gomusic import GomusicConfig, GomusicDownloader, GomusicMatcher
from l16a.infra.process import CommandError, CommandOutput


class FakeRunner:
    """Return canned outputs and record the commands it received."""

    def __init__(self, output: CommandOutput) -> None:
        self.output = output
        self.calls: list[tuple[list[str], str | None, Path | None]] = []

    def run(
        self,
        arguments: Sequence[str],
        stdin: str | None = None,
        cwd: Path | None = None,
        on_output: Callable[[str], None] | None = None,
    ) -> CommandOutput:
        _ = on_output
        self.calls.append((list(arguments), stdin, cwd))
        return self.output


def _workspace() -> Workspace:
    return Workspace(
        name="Christmas Came Early",
        tracks=(
            Track(
                number=1,
                title="Christmas Came Early",
                artist="LISA",
                album="Christmas Came Early",
                year=2026,
                cover=Path("cover.jpg"),
            ),
            Track(
                number=2,
                title="Leave With Me",
                artist="LISA",
                album="Christmas Came Early",
                year=2026,
                cover=Path("cover.jpg"),
            ),
        ),
    )


def _match_response() -> str:
    return json.dumps(
        {
            "artist": "LISA",
            "album": "Christmas Came Early",
            "providers": [
                {"name": "tidal", "status": "ready"},
                {"name": "qobuz", "status": "unavailable", "reason": "qobuz login failed"},
            ],
            "tracks": [
                {
                    "number": 1,
                    "title": "Christmas Came Early",
                    "studio": {
                        "status": "matched",
                        "provider": "tidal",
                        "id": "584791181",
                        "quality": "FLAC 48 kHz 24-bit",
                    },
                    "atmos": {
                        "status": "matched",
                        "provider": "tidal",
                        "id": "584792237",
                        "quality": "Dolby Atmos",
                    },
                    "360ra": {
                        "status": "matched",
                        "provider": "amazon",
                        "id": "B0HTGSD8FG",
                        "quality": "360RA",
                    },
                },
                {
                    "number": 2,
                    "title": "Leave With Me",
                    "studio": {
                        "status": "ambiguous",
                        "candidates": [
                            {
                                "provider": "tidal",
                                "id": "1",
                                "title": "Leave With Me",
                                "album": "Always Lalisa",
                                "quality": "FLAC 48 kHz 24-bit",
                            },
                            {
                                "provider": "tidal",
                                "id": "2",
                                "title": "Leave With Me",
                                "album": "Single",
                                "quality": "FLAC 44.1 kHz 16-bit",
                            },
                        ],
                    },
                    "atmos": {"status": "missing"},
                    "360ra": {"status": "missing"},
                },
            ],
        }
    )


def test_matcher_sends_the_release_request_and_parses_all_roles() -> None:
    """The adapter sends each release metadata over stdin and maps every outcome."""
    runner = FakeRunner(CommandOutput(stdout=_match_response(), stderr="", returncode=0))
    config_file = Path("cfg") / "config.toml"
    config = GomusicConfig(executable="gomusic.exe", config=config_file)

    report = GomusicMatcher(config, runner).match(_workspace(), ("tidal", "qobuz"))

    arguments, stdin, cwd = runner.calls[0]
    assert cwd == config_file.parent
    assert arguments == [
        "gomusic.exe",
        "-c",
        str(config_file),
        "match",
        "--providers",
        "tidal,qobuz",
    ]
    assert stdin is not None
    assert json.loads(stdin) == {
        "artist": "LISA",
        "album": "Christmas Came Early",
        "year": 2026,
        "tracks": [
            {"number": 1, "title": "Christmas Came Early"},
            {"number": 2, "title": "Leave With Me"},
        ],
    }
    assert [(provider.name, provider.state) for provider in report.providers] == [
        ("tidal", ProviderState.READY),
        ("qobuz", ProviderState.UNAVAILABLE),
    ]
    assert report.providers[1].reason == "qobuz login failed"

    first = report.tracks[0]
    assert first.studio.status is MatchStatus.MATCHED
    assert first.studio.provider == "tidal"
    assert first.studio.id == "584791181"
    assert first.studio.quality == "FLAC 48 kHz 24-bit"
    assert first.atmos.id == "584792237"
    assert first.atmos.quality == "Dolby Atmos"
    assert first.sony_360ra.status is MatchStatus.MATCHED
    assert first.sony_360ra.provider == "amazon"
    assert first.sony_360ra.id == "B0HTGSD8FG"
    assert first.sony_360ra.quality == "360RA"

    second = report.tracks[1]
    assert second.studio.status is MatchStatus.AMBIGUOUS
    assert [candidate.id for candidate in second.studio.candidates] == ["1", "2"]
    assert second.studio.candidates[0].album == "Always Lalisa"
    assert second.atmos.status is MatchStatus.MISSING
    assert second.atmos.candidates == ()
    assert second.sony_360ra.status is MatchStatus.MISSING


def test_matcher_omits_config_flag_when_no_config_is_configured() -> None:
    """The executable is called directly when there is no config file."""
    runner = FakeRunner(CommandOutput(stdout=_match_response(), stderr="", returncode=0))

    GomusicMatcher(runner=runner).match(_workspace(), ("tidal",))

    arguments, _, cwd = runner.calls[0]
    assert cwd is None
    assert arguments == ["gomusic", "match", "--providers", "tidal"]


def test_matcher_raises_a_command_error_with_stderr() -> None:
    """A failed gomusic run reports the captured error text."""
    runner = FakeRunner(CommandOutput(stdout="", stderr="boom", returncode=2))

    with pytest.raises(CommandError, match="boom"):
        GomusicMatcher(runner=runner).match(_workspace(), ("tidal",))


def test_matcher_defaults_360ra_to_missing_for_older_responses() -> None:
    """A response without the 360ra key keeps the other roles usable."""
    payload = json.loads(_match_response())
    del payload["tracks"][0]["360ra"]
    runner = FakeRunner(CommandOutput(stdout=json.dumps(payload), stderr="", returncode=0))

    report = GomusicMatcher(runner=runner).match(_workspace(), ("tidal",))

    assert report.tracks[0].studio.id == "584791181"
    assert report.tracks[0].sony_360ra.status is MatchStatus.MISSING


def test_matcher_raises_when_gomusic_prints_invalid_json() -> None:
    """Unexpected stdout is reported instead of parsed silently."""
    runner = FakeRunner(CommandOutput(stdout="not json", stderr="", returncode=0))

    with pytest.raises(RuntimeError, match="invalid gomusic match output"):
        GomusicMatcher(runner=runner).match(_workspace(), ("tidal",))


def _download_request(tmp_path: Path, name: str = "studio") -> DownloadRequest:
    return DownloadRequest(
        provider="tidal",
        track_id="584791181",
        output_dir=tmp_path / "project",
        name=name,
    )


def test_downloader_runs_headless_dl_and_returns_the_reported_path(tmp_path: Path) -> None:
    """The last stdout line is the written file path."""
    written = tmp_path / "project" / "studio.m4a"
    written.parent.mkdir(parents=True)
    written.write_bytes(b"audio")
    runner = FakeRunner(
        CommandOutput(
            stdout=f"log line\n{written}\n",
            stderr="",
            returncode=0,
        )
    )
    config_file = Path("cfg") / "config.toml"
    config = GomusicConfig(executable="gomusic.exe", config=config_file)

    result = GomusicDownloader(config, runner).download(_download_request(tmp_path))

    arguments, stdin, cwd = runner.calls[0]
    assert cwd == config_file.parent
    assert arguments == [
        "gomusic.exe",
        "-c",
        str(config_file),
        "dl",
        "--no-tui",
        "--provider",
        "tidal",
        "--id",
        "584791181",
        "--out",
        str(tmp_path / "project"),
        "--name",
        "studio",
    ]
    assert stdin is None
    assert result.path == written


def test_downloader_uses_the_name_it_is_given(tmp_path: Path) -> None:
    """The Atmos role can be saved as dolby.m4a."""
    written = tmp_path / "project" / "dolby.m4a"
    written.parent.mkdir(parents=True)
    written.write_bytes(b"audio")
    runner = FakeRunner(CommandOutput(stdout=f"{written}\n", stderr="", returncode=0))

    GomusicDownloader(runner=runner).download(_download_request(tmp_path, name="dolby"))

    arguments, _, cwd = runner.calls[0]
    assert cwd is None
    assert arguments[-2:] == ["--name", "dolby"]
    assert arguments[0] == "gomusic"
    assert "-c" not in arguments


def test_downloader_raises_when_gomusic_reports_no_path(tmp_path: Path) -> None:
    """Empty stdout is an error."""
    runner = FakeRunner(CommandOutput(stdout="", stderr="", returncode=0))

    with pytest.raises(RuntimeError, match="did not report"):
        GomusicDownloader(runner=runner).download(_download_request(tmp_path))


def test_downloader_raises_when_the_reported_file_is_missing(tmp_path: Path) -> None:
    """A reported path must exist on disk."""
    runner = FakeRunner(
        CommandOutput(stdout=str(tmp_path / "missing.m4a"), stderr="", returncode=0)
    )

    with pytest.raises(RuntimeError, match="missing file"):
        GomusicDownloader(runner=runner).download(_download_request(tmp_path))


def test_downloader_raises_a_command_error_with_stderr(tmp_path: Path) -> None:
    """A failed download reports the gomusic error text."""
    runner = FakeRunner(CommandOutput(stdout="", stderr="denied", returncode=1))

    with pytest.raises(CommandError, match="denied"):
        GomusicDownloader(runner=runner).download(_download_request(tmp_path))


def test_working_dir_prefers_the_explicit_directory(tmp_path: Path) -> None:
    """An explicit working directory wins over the config folder."""
    config = GomusicConfig(
        executable="gomusic.exe",
        config=tmp_path / "config.toml",
        working_dir=tmp_path,
    )

    assert config.resolved_working_dir() == tmp_path


def test_working_dir_defaults_to_the_executable_folder() -> None:
    """An executable given by path runs from its own folder."""
    config = GomusicConfig(executable=str(Path("tools") / "gomusic.exe"))

    assert config.resolved_working_dir() == Path("tools")


def test_working_dir_is_none_for_a_bare_executable_name() -> None:
    """A bare executable name keeps the current directory."""
    assert GomusicConfig().resolved_working_dir() is None
