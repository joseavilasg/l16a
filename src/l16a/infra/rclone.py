"""rclone adapter for Teldrive and other remote storage."""

from __future__ import annotations

import json
import subprocess  # nosec
import time
from collections.abc import Sequence
from pathlib import Path
from typing import cast

from l16a.application.files import filter_included, relative_sizes, unmatched_remote
from l16a.application.ports.remote_storage import StatsCallback
from l16a.infra.settings import RcloneSettings

_MISSING_FOLDER_CODE = 3


def parse_listing(text: str) -> dict[str, int]:
    """Parse `rclone lsjson --files-only` output into relative path sizes."""
    trimmed = text.strip()
    if not trimmed or trimmed == "null":
        return {}
    entries = cast(list[dict[str, object]], json.loads(trimmed))
    files: dict[str, int] = {}
    for entry in entries:
        path = entry.get("Path")
        size = entry.get("Size")
        if isinstance(path, str) and isinstance(size, int):
            files[path] = size
    return files


class RcloneStorage:
    """Copy folders with rclone and verify their sizes after every transfer."""

    def __init__(
        self,
        settings: RcloneSettings,
        *,
        confirm_wait: float = 120.0,
        confirm_poll: float = 5.0,
    ) -> None:
        """Store the rclone configuration and verification timing."""
        self._binary = settings.binary
        self._config = settings.config
        self._transfers = settings.transfers
        self._retries = settings.retries
        self._confirm_wait = confirm_wait
        self._confirm_poll = confirm_poll

    def _command(self, arguments: Sequence[str]) -> list[str]:
        command = [self._binary, *arguments]
        if self._config is not None:
            command.extend(["--config", str(self._config)])
        return command

    def _run_streaming(
        self,
        arguments: Sequence[str],
        on_stats: StatsCallback | None,
    ) -> None:
        command = self._command(arguments)
        lines: list[str] = []
        process = subprocess.Popen(  # noqa: S603
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        assert process.stdout is not None  # noqa: S101
        for raw in process.stdout:
            line = raw.rstrip("\r\n")
            if line:
                lines.append(line)
                if on_stats is not None and ("%" in line or "Transferred:" in line):
                    on_stats(line.strip())
        returncode = process.wait()
        if returncode != 0:
            tail = "\n".join(lines[-8:])
            msg = f"rclone {arguments[0]} failed with code {returncode}: {tail}"
            raise RuntimeError(msg)

    def _run_capture(self, arguments: Sequence[str]) -> tuple[str, str, int]:
        command = self._command(arguments)
        completed = subprocess.run(  # noqa: S603
            command,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        return completed.stdout, completed.stderr, completed.returncode

    def list_files(self, remote: str) -> dict[str, int]:
        """List relative file sizes under `remote`."""
        stdout, stderr, returncode = self._run_capture(
            ["lsjson", remote, "--files-only", "--recursive"]
        )
        if returncode == _MISSING_FOLDER_CODE or "directory not found" in stderr.lower():
            return {}
        if returncode != 0:
            msg = f"rclone lsjson failed for {remote}: {stderr.strip() or stdout.strip()}"
            raise RuntimeError(msg)
        return parse_listing(stdout)

    def _verify(
        self,
        remote: str,
        expected: dict[str, int],
        *,
        local: Path | None = None,
    ) -> None:
        deadline = time.monotonic() + max(0.0, self._confirm_wait)
        while True:
            held = self.list_files(remote) if local is None else _local_files(local)
            missing = unmatched_remote(expected, held)
            if not missing:
                return
            if time.monotonic() >= deadline:
                msg = f"remote verification failed for {remote}: {missing[0]} is missing or differs"
                raise RuntimeError(msg)
            time.sleep(max(0.0, self._confirm_poll))

    def copy_to_remote(
        self,
        local: Path,
        remote: str,
        on_stats: StatsCallback | None = None,
    ) -> None:
        """Copy `local` to `remote`, then verify every relative path and size."""
        expected = relative_sizes(local)
        arguments = [
            "copy",
            str(local),
            remote,
            "--size-only",
            "--transfers",
            str(self._transfers),
            "--checkers",
            "8",
            "--retries",
            str(self._retries),
            "--stats",
            "1s",
            "--stats-one-line",
            "-v",
        ]
        self._run_streaming(arguments, on_stats)
        self._verify(remote, expected)

    def copy_from_remote(
        self,
        remote: str,
        local: Path,
        include: Sequence[str] = (),
        on_stats: StatsCallback | None = None,
    ) -> None:
        """Copy `remote` into `local`, then verify the copied files."""
        remote_files = self.list_files(remote)
        if not remote_files:
            msg = f"remote folder not found or empty: {remote}"
            raise FileNotFoundError(msg)
        expected = filter_included(remote_files, include)
        if not expected:
            msg = f"no remote files match the requested filter under {remote}"
            raise ValueError(msg)
        local.mkdir(parents=True, exist_ok=True)
        arguments = [
            "copy",
            remote,
            str(local),
            "--size-only",
            "--transfers",
            str(self._transfers),
            "--checkers",
            "8",
            "--retries",
            str(self._retries),
            "--stats",
            "1s",
            "--stats-one-line",
            "-v",
        ]
        for pattern in include:
            arguments.extend(["--include", pattern])
        self._run_streaming(arguments, on_stats)
        self._verify(remote, expected, local=local)


def _local_files(root: Path) -> dict[str, int]:
    if not root.is_dir():
        return {}
    return {
        path.relative_to(root).as_posix(): path.stat().st_size
        for path in root.rglob("*")
        if path.is_file()
    }
