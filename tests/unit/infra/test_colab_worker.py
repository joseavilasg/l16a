"""Tests for the standalone Colab worker helpers."""

from __future__ import annotations

import fnmatch
import subprocess
from pathlib import Path

import pytest

from l16a.infra import colab_worker as worker


def _touch(path: Path, content: bytes = b"data") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return path


def test_matching_files_filters_by_stage_includes(tmp_path: Path) -> None:
    """Include patterns select only the files of the needed stages."""
    files = [
        "studio.flac",
        "dolby.m4a",
        "360ra.mp4",
        "360ra.toml",
        "_atmos_work/dolby_channel.wav",
        "_360ra_work/360ra_channels.wav",
        "unrelated.txt",
    ]
    for name in files:
        _touch(tmp_path / name)

    assert worker.matching_files(tmp_path, ["studio.*", "_studio_work/**"]) == ["studio.flac"]
    assert worker.matching_files(tmp_path, ["dolby.*", "_atmos_work/**"]) == [
        "_atmos_work/dolby_channel.wav",
        "dolby.m4a",
    ]
    assert worker.matching_files(tmp_path, ["360ra.*", "_360ra_work/**"]) == [
        "360ra.mp4",
        "360ra.toml",
        "_360ra_work/360ra_channels.wav",
    ]


def test_materialize_model_input_cleans_and_selects_files(tmp_path: Path) -> None:
    """Each model run receives only the files its missing stages read."""
    staging = tmp_path / "staging"
    _touch(staging / "studio.flac")
    _touch(staging / "dolby.m4a")
    _touch(staging / "_atmos_work" / "dolby_channel.wav")
    destination = tmp_path / "input" / "project"
    _touch(destination / "stale.txt")

    worker.materialize_model_input(staging, destination, ["dolby.*", "_atmos_work/**"])

    assert not (destination / "stale.txt").exists()
    assert not (destination / "studio.flac").exists()
    assert (destination / "dolby.m4a").read_bytes() == b"data"
    assert (destination / "_atmos_work" / "dolby_channel.wav").read_bytes() == b"data"


def test_materialize_model_input_rejects_empty_selection(tmp_path: Path) -> None:
    """A plan whose includes match no staged file fails clearly."""
    staging = tmp_path / "staging"
    _touch(staging / "studio.flac")

    with pytest.raises(FileNotFoundError, match="no staged input files"):
        worker.materialize_model_input(tmp_path / "out", tmp_path / "dest", ["360ra.*"])


def test_copy_required_inputs_downloads_selected_and_touches_work(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Remote inputs are copied through rclone, verified and work mtimes refreshed."""
    staging = tmp_path / "staging"
    remote = {
        "studio.flac": 4,
        "dolby.m4a": 4,
        "_atmos_work/dolby_channel.wav": 4,
        "unrelated.bin": 4,
    }
    commands: list[list[str]] = []

    def fake_list_remote(_remote: str) -> dict[str, int]:
        return dict(remote)

    def fake_run(label: str, command: list[str], **_kwargs: object) -> int:
        _ = label
        commands.append(command)
        destination = Path(next(arg for arg in command if arg.endswith("staging")))
        includes = [command[i + 1] for i, arg in enumerate(command) if arg == "--include"]
        for name, size in remote.items():
            if any(fnmatch.fnmatch(name, pattern) for pattern in includes):
                _touch(destination / name, b"x" * size)
        return 0

    monkeypatch.setattr(worker, "list_remote", fake_list_remote)
    monkeypatch.setattr(worker, "run", fake_run)

    worker.copy_required_inputs(
        "teldrive:audiost/input/proj",
        staging,
        ["dolby.*", "_atmos_work/**"],
        4,
        2,
    )

    assert (staging / "dolby.m4a").read_bytes() == b"xxxx"
    assert (staging / "_atmos_work" / "dolby_channel.wav").read_bytes() == b"xxxx"
    assert not (staging / "studio.flac").exists()
    assert not (staging / "unrelated.bin").exists()
    assert "--include" in commands[0]
    assert commands[0].count("--include") == 2


def test_copy_required_inputs_rejects_empty_remote_match(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """A plan whose includes match nothing on the remote fails before rclone."""

    def fake_list_remote(_remote: str) -> dict[str, int]:
        return {"studio.flac": 4}

    monkeypatch.setattr(worker, "list_remote", fake_list_remote)

    with pytest.raises(FileNotFoundError, match="no remote input files match"):
        worker.copy_required_inputs(
            "teldrive:audiost/input/proj", tmp_path / "staging", ["360ra.*"], 4, 2
        )


def test_list_remote_reports_command_failures(monkeypatch: pytest.MonkeyPatch) -> None:
    """Unexpected rclone failures are not treated as an empty folder."""

    def fake_run(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess([], 1, stdout="", stderr="boom")

    monkeypatch.setattr(worker.subprocess, "run", fake_run)

    with pytest.raises(RuntimeError, match="rclone lsjson failed"):
        worker.list_remote("teldrive:audiost/input/proj")


def test_install_audiost_uses_best_match_across_indexes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Requirements resolve from PyPI when the torch index lacks a pinned version."""
    commands: list[list[str]] = []

    def fake_run(_label: str, command: list[str], **_kwargs: object) -> None:
        commands.append(command)

    def fake_log(_message: str) -> None:
        return None

    monkeypatch.setattr(worker, "AUDIOST", tmp_path / "audiost")
    monkeypatch.setattr(worker, "ensure_uv", lambda: "uv")
    monkeypatch.setattr(worker, "log", fake_log)
    monkeypatch.setattr(worker, "run", fake_run)

    worker.install_audiost()

    requirements = commands[-1]
    assert requirements[:5] == ["uv", "pip", "install", "--python", worker.VENV_PYTHON]
    assert requirements[5:7] == ["--index-strategy", "unsafe-best-match"]
    assert requirements[-2:] == ["-r", "requirements.colab.txt"]


def test_write_exit_records_status(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """The local poller sees the worker exit code through the marker file."""
    exit_file = tmp_path / "l16a_job.exit"
    monkeypatch.setattr(worker, "EXIT_FILE", exit_file)

    worker.write_exit(0)

    assert exit_file.read_text(encoding="utf-8") == "0"


def test_rclone_command_quiet_hides_progress() -> None:
    """Periodic checkpoints avoid printing rclone stats into the job log."""
    command = worker.rclone_command(["copy", "src", "dst"], 4, 2, quiet=True)
    assert "--quiet" in command
    assert "--stats" not in command


def test_upload_directory_reports_rclone_failures(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """A failed upload returns False instead of raising inside a checkpoint."""
    local = tmp_path / "output"
    _touch(local / "a.wav")
    commands: list[list[str]] = []

    def fake_run(_label: str, command: list[str], **_kwargs: object) -> int:
        commands.append(command)
        return 1

    def fake_log(_message: str) -> None:
        return None

    monkeypatch.setattr(worker, "run", fake_run)
    monkeypatch.setattr(worker, "log", fake_log)

    assert worker.upload_directory(local, "teldrive:out", "upload", 4, 2) is False
    assert commands[0][1:4] == ["copy", str(local), "teldrive:out"]


def test_checkpoint_uploader_skips_unchanged_snapshot(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Model checkpoints upload changed files and verify only after copying."""
    local = tmp_path / "output" / "song" / "model"
    _touch(local / "a.wav", b"one")
    calls: list[list[str]] = []
    verified: list[str] = []

    def fake_run(_label: str, command: list[str], **_kwargs: object) -> int:
        calls.append(command)
        return 0

    def fake_verify(remote: str, _local: Path) -> None:
        verified.append(remote)

    monkeypatch.setattr(worker, "run", fake_run)
    monkeypatch.setattr(worker, "verify_remote", fake_verify)
    uploader = worker.CheckpointUploader(
        tmp_path / "output",
        "teldrive:out/song",
        4,
        2,
        120,
    )

    assert uploader.upload(local, "teldrive:out/song/model", "upload", verify=True) is True
    assert len(calls) == 1
    assert verified == ["teldrive:out/song/model"]

    assert uploader.upload(local, "teldrive:out/song/model", "upload", verify=True) is True
    assert len(calls) == 1

    _touch(local / "a.wav", b"updated")
    assert uploader.upload(local, "teldrive:out/song/model", "upload", verify=True) is True
    assert len(calls) == 2


def test_checkpoint_uploader_interval_disabled_does_not_start_thread(tmp_path: Path) -> None:
    """An interval of zero disables periodic uploads but keeps model checkpoints."""
    uploader = worker.CheckpointUploader(tmp_path, "teldrive:out", 4, 2, 0)
    uploader.start()
    uploader.stop()
    assert uploader._thread is None  # pyright: ignore[reportPrivateUsage]
