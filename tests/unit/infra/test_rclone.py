"""Tests for the rclone storage adapter."""

import json
from collections.abc import Sequence
from fnmatch import fnmatch
from pathlib import Path

import pytest

from l16a.application.ports.remote_storage import StatsCallback
from l16a.infra.rclone import RcloneStorage, parse_listing
from l16a.infra.settings import RcloneSettings


def test_parse_listing_reads_paths_and_sizes() -> None:
    """`rclone lsjson` entries become a path-to-size map."""
    text = json.dumps(
        [
            {"Path": "studio.m4a", "Size": 10, "IsDir": False},
            {"Path": "sub/dolby.m4a", "Size": 25, "IsDir": False},
            {"Path": "ignored", "IsDir": True},
        ]
    )

    assert parse_listing(text) == {"studio.m4a": 10, "sub/dolby.m4a": 25}


def test_parse_listing_handles_empty_and_null() -> None:
    """An absent folder answers empty output or null."""
    assert parse_listing("") == {}
    assert parse_listing("null\n") == {}


class FakeRclone(RcloneStorage):
    """Simulate rclone transfers by copying between local and an in-memory remote."""

    def __init__(self, settings: RcloneSettings | None = None) -> None:
        super().__init__(settings or RcloneSettings(binary="rclone"), confirm_wait=0.0)
        self.commands: list[list[str]] = []
        self.remote: dict[str, dict[str, int]] = {}
        self.contents: dict[str, dict[str, bytes]] = {}
        self.fail_copy = False

    def _resolve(self, remote: str) -> dict[str, int]:
        return self.remote.get(remote, {})

    def _run_streaming(
        self,
        arguments: Sequence[str],
        on_stats: StatsCallback | None = None,
    ) -> None:
        arguments = list(arguments)
        self.commands.append(self._command(arguments))
        if on_stats is not None:
            on_stats("50%")
        if self.fail_copy:
            msg = "copy failed"
            raise RuntimeError(msg)
        source, destination = arguments[1], arguments[2]
        if arguments[0] != "copy":
            return
        if destination.startswith("teldrive:"):
            local = Path(source)
            files = {
                p.relative_to(local).as_posix(): p.stat().st_size
                for p in local.rglob("*")
                if p.is_file()
            }
            self.remote[destination] = files
            self.contents[destination] = {
                p.relative_to(local).as_posix(): p.read_bytes()
                for p in local.rglob("*")
                if p.is_file()
            }
        else:
            includes = [
                arguments[index + 1] for index, item in enumerate(arguments) if item == "--include"
            ]
            local = Path(destination)
            for name, data in self.contents.get(source, {}).items():
                if includes and not any(fnmatch(name, pattern) for pattern in includes):
                    continue
                target = local / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)

    def _run_capture(self, arguments: Sequence[str]) -> tuple[str, str, int]:
        arguments = list(arguments)
        self.commands.append(self._command(arguments))
        if arguments[0] == "lsjson":
            remote = arguments[1]
            files = self._resolve(remote)
            if not files:
                return "", "directory not found", 3
            payload = json.dumps(
                [{"Path": name, "Size": size, "IsDir": False} for name, size in files.items()]
            )
            return payload, "", 0
        return "", "", 1


def test_copy_to_remote_sends_directory_and_verifies(tmp_path: Path) -> None:
    """Upload uses size-only comparison and checks the remote listing."""
    local = tmp_path / "project"
    local.mkdir()
    (local / "studio.m4a").write_bytes(b"a" * 10)
    (local / "_atmos_work").mkdir()
    (local / "_atmos_work" / "dolby_channel.wav").write_bytes(b"b" * 20)
    storage = FakeRclone(
        RcloneSettings(binary="rclone", config=Path("rclone.conf"), transfers=4, retries=2)
    )
    stats: list[str] = []

    storage.copy_to_remote(local, "teldrive:audiost/input/project", stats.append)

    assert stats == ["50%"]
    copy_command = storage.commands[0]
    assert copy_command[1:4] == ["copy", str(local), "teldrive:audiost/input/project"]
    assert "--size-only" in copy_command
    assert "--config" in copy_command
    assert "rclone.conf" in copy_command
    assert copy_command[copy_command.index("--transfers") + 1] == "4"
    assert copy_command[copy_command.index("--retries") + 1] == "2"
    assert storage.remote["teldrive:audiost/input/project"] == {
        "studio.m4a": 10,
        "_atmos_work/dolby_channel.wav": 20,
    }


def test_copy_to_remote_fails_when_verification_does_not_match(tmp_path: Path) -> None:
    """A remote that never lists the uploaded size is an error."""
    local = tmp_path / "project"
    local.mkdir()
    (local / "studio.m4a").write_bytes(b"a" * 10)
    storage = FakeRclone()

    def missing_remote(arguments: Sequence[str], _on_stats: StatsCallback | None = None) -> None:
        storage.commands.append(list(arguments))

    storage._run_streaming = missing_remote  # type: ignore[method-assign]
    with pytest.raises(RuntimeError, match="verification failed"):
        storage.copy_to_remote(local, "teldrive:audiost/input/project")


def test_copy_from_remote_filters_by_include_and_verifies(tmp_path: Path) -> None:
    """Pulling one model passes --include and writes the matching files."""
    storage = FakeRclone()
    remote = "teldrive:audiost/output/project"
    storage.contents[remote] = {
        "ModelA/studio/a.wav": b"1" * 5,
        "ModelB/studio/b.wav": b"2" * 7,
    }
    storage.remote[remote] = {"ModelA/studio/a.wav": 5, "ModelB/studio/b.wav": 7}
    local = tmp_path / "project"

    storage.copy_from_remote(remote, local, ("ModelA/**",))

    command = next(item for item in storage.commands if item[1] == "copy")
    assert "--include" in command
    assert command[command.index("--include") + 1] == "ModelA/**"
    assert (local / "ModelA/studio/a.wav").read_bytes() == b"1" * 5
    assert not (local / "ModelB/studio/b.wav").exists()


def test_list_files_returns_empty_when_remote_is_absent() -> None:
    """A missing remote folder is not an error for listing."""
    assert FakeRclone().list_files("teldrive:audiost/input/missing") == {}


def test_copy_from_remote_fails_when_remote_is_empty(tmp_path: Path) -> None:
    """Pulling an unknown project reports the missing remote folder."""
    with pytest.raises(FileNotFoundError, match="remote folder not found"):
        FakeRclone().copy_from_remote("teldrive:audiost/output/missing", tmp_path / "out")


def test_copy_from_remote_fails_when_filter_matches_nothing(tmp_path: Path) -> None:
    """An unknown model filter is reported instead of copying nothing."""
    storage = FakeRclone()
    storage.remote["teldrive:audiost/output/project"] = {"ModelA/a.wav": 1}

    with pytest.raises(ValueError, match="no remote files"):
        storage.copy_from_remote(
            "teldrive:audiost/output/project",
            tmp_path / "out",
            ("ModelZ/**",),
        )
