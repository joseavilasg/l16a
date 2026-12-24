"""Worker executed inside a Colab runtime by `l16a separate`.

The file is uploaded verbatim to `/content/l16a_worker.py` and executed there,
so it must only depend on the Python standard library and the tools present in
a fresh Colab GPU runtime.
"""

from __future__ import annotations

import fnmatch
import json
import os
import shutil
import subprocess
import threading
import time
from contextlib import suppress
from pathlib import Path
from typing import cast

MISSING_FOLDER_CODE = 3
CONTENT = Path("/content")
AUDIOST = CONTENT / "audiost"
RCLONE = CONTENT / "rclone"
RCLONE_BIN = CONTENT / "tdcopy"
RCLONE_CONFIG = CONTENT / "rclone.conf"
VENV_PYTHON = ".venv/bin/python"
JOB_FILE = CONTENT / "l16a_job.json"
EXIT_FILE = CONTENT / "l16a_job.exit"
VERIFY_WAIT_SECONDS = 120.0
VERIFY_POLL_SECONDS = 5.0


def log(message: str) -> None:
    """Print a tagged progress line that l16a forwards to the local terminal."""
    print(f"[l16a] {message}", flush=True)  # noqa: T201


def run(  # noqa: PLR0913
    label: str,
    command: list[str],
    *,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
    check: bool = True,
    stream: bool = True,
    redact: str | None = None,
) -> int:
    """Run a command, print its output and optionally fail on a non-zero exit."""
    full_env = {**os.environ, **(env or {})}
    process = subprocess.Popen(  # noqa: S603
        command,
        cwd=str(cwd) if cwd is not None else None,
        env=full_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )
    assert process.stdout is not None  # noqa: S101
    captured: list[str] = []
    for raw in process.stdout:
        line = raw.replace(redact, "***") if redact else raw
        captured.append(line)
        if stream:
            print(line, end="", flush=True)  # noqa: T201
    returncode = process.wait()
    if not stream:
        _print_redacted(captured, redact)
    if check and returncode != 0:
        tail = "".join(captured[-12:]).strip()
        msg = f"{label} failed with exit code {returncode}: {tail}"
        raise RuntimeError(msg)
    return returncode


def _print_redacted(lines: list[str], secret: str | None) -> None:
    for line in lines:
        safe = line.replace(secret, "***") if secret else line
        print(safe, end="", flush=True)  # noqa: T201


def clone_repo(target: Path, repo: str, token: str) -> None:
    """Clone a GitHub repository with a token and remove the token from origin."""
    if (target / ".git").is_dir():
        return
    if target.exists():
        shutil.rmtree(target)
    url = f"https://x-access-token:{token}@github.com/{repo}.git"
    log(f"cloning {repo}")
    run(f"git clone {repo}", ["git", "clone", url, str(target)], stream=False, redact=token)
    run(
        f"git origin {repo}",
        ["git", "-C", str(target), "remote", "set-url", "origin", f"https://github.com/{repo}.git"],
    )


def install_rclone() -> None:
    """Install the Teldrive-capable rclone build used by audiost.

    The binary is renamed before use because Colab revokes GPU runtimes when a
    process named `rclone` starts transferring data (google-colab-cli #364).
    """
    if RCLONE_BIN.exists():
        return
    if not RCLONE.exists():
        log("installing rclone")
        run(
            "rclone install",
            [
                "bash",
                "-lc",
                "curl -s https://i.jpillora.com/joseavilasg/rclone?as=rclone "
                "| bash > /dev/null 2>&1",
            ],
            cwd=CONTENT,
        )
    if not RCLONE.exists():
        msg = "rclone installer did not create /content/rclone"
        raise FileNotFoundError(msg)
    RCLONE.replace(RCLONE_BIN)


def ensure_uv() -> str:
    """Install uv when absent and return its executable path."""
    found = shutil.which("uv")
    if found:
        return found
    local = Path.home() / ".local/bin/uv"
    if not local.exists():
        log("installing uv")
        run(
            "uv install",
            ["bash", "-lc", "curl -LsSf https://astral.sh/uv/install.sh | sh"],
        )
    if not local.exists():
        msg = "uv installer did not create ~/.local/bin/uv"
        raise FileNotFoundError(msg)
    return str(local)


def install_audiost() -> None:
    """Create the venv and install the GPU requirements from the notebook."""
    python = AUDIOST / VENV_PYTHON
    uv = ensure_uv()
    base_env = {"VIRTUAL_ENV": str(AUDIOST / ".venv")}
    if not python.exists():
        log("creating audiost venv")
        run("uv venv", [uv, "venv", "--python", "3.12.12", ".venv"], cwd=AUDIOST, env=base_env)
        log("installing torch")
        run(
            "install torch",
            [
                uv,
                "pip",
                "install",
                "--python",
                VENV_PYTHON,
                "torch",
                "torchaudio",
                "--index-url",
                "https://download.pytorch.org/whl/cu126",
            ],
            cwd=AUDIOST,
            env=base_env,
        )
        log("installing requirements")
        run(
            "install requirements",
            [
                uv,
                "pip",
                "install",
                "--python",
                VENV_PYTHON,
                "--index-strategy",
                "unsafe-best-match",
                "-r",
                "requirements.colab.txt",
            ],
            cwd=AUDIOST,
            env=base_env,
        )


def rclone_command(
    subcommand: list[str], transfers: int, retries: int, *, quiet: bool = False
) -> list[str]:
    """Build one rclone invocation against the uploaded configuration."""
    command = [
        str(RCLONE_BIN),
        *subcommand,
        "--config",
        str(RCLONE_CONFIG),
        "--transfers",
        str(transfers),
        "--checkers",
        "8",
        "--retries",
        str(retries),
    ]
    if quiet:
        command.append("--quiet")
    else:
        command.extend(["--stats", "1s", "--stats-one-line", "-v"])
    return command


def list_remote(remote: str) -> dict[str, int]:
    """Return the remote files and their sizes, or an empty map if absent."""
    command = [
        str(RCLONE_BIN),
        "lsjson",
        remote,
        "--files-only",
        "--recursive",
        "--config",
        str(RCLONE_CONFIG),
    ]
    process = subprocess.run(  # noqa: S603
        command,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if process.returncode != 0:
        if (
            "directory not found" in process.stderr.lower()
            or process.returncode == MISSING_FOLDER_CODE
        ):
            return {}
        msg = f"rclone lsjson failed for {remote}: {process.stderr.strip()}"
        raise RuntimeError(msg)
    trimmed = process.stdout.strip()
    if not trimmed or trimmed == "null":
        return {}
    entries = json.loads(trimmed)
    return {str(entry["Path"]): int(entry["Size"]) for entry in entries}


def local_files(root: Path) -> dict[str, int]:
    """Return relative paths to sizes for every file under `root`."""
    return {
        path.relative_to(root).as_posix(): path.stat().st_size
        for path in root.rglob("*")
        if path.is_file()
    }


def copy_to(content: str, destination: Path, label: str, transfers: int, retries: int) -> None:
    """Copy a remote path into the runtime and verify the bytes arrived."""
    log(label)
    destination.parent.mkdir(parents=True, exist_ok=True)
    run(
        label,
        rclone_command(["copy", content, str(destination), "--size-only"], transfers, retries),
    )


def verify_remote(remote: str, local: Path) -> None:
    """Wait until the remote listing matches the local folder sizes."""
    expected = local_files(local)
    deadline = time.monotonic() + VERIFY_WAIT_SECONDS
    while True:
        held = list_remote(remote)
        missing = [name for name, size in expected.items() if held.get(name) != size]
        if not missing:
            return
        if time.monotonic() >= deadline:
            msg = f"remote verification failed for {remote}: {missing[0]} is missing"
            raise RuntimeError(msg)
        log(f"waiting for remote verification: {missing[0]}")
        time.sleep(VERIFY_POLL_SECONDS)


def upload_directory(  # noqa: PLR0913
    local_dir: Path,
    remote: str,
    label: str,
    transfers: int,
    retries: int,
    *,
    quiet: bool = False,
) -> bool:
    """Copy a local directory to the remote and report whether rclone succeeded."""
    if not local_dir.is_dir():
        return False
    command = rclone_command(
        ["copy", str(local_dir), remote, "--size-only"],
        transfers,
        retries,
        quiet=quiet,
    )
    code = run(label, command, check=False, stream=not quiet)
    if code != 0:
        log(f"{label} failed with exit code {code}")
        return False
    return True


class CheckpointUploader:
    """Upload completed work after models and periodically during inference."""

    def __init__(
        self,
        output_dir: Path,
        remote_output: str,
        transfers: int,
        retries: int,
        interval: float,
    ) -> None:
        """Store upload settings and prepare the periodic thread state."""
        self.output_dir = output_dir
        self.remote_output = remote_output
        self.transfers = transfers
        self.retries = retries
        self.interval = interval
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_snapshots: dict[tuple[str, str], dict[str, int]] = {}

    def upload(  # noqa: PLR0913
        self,
        local_dir: Path,
        remote: str,
        label: str,
        *,
        quiet: bool = True,
        verify: bool = False,
        force: bool = False,
    ) -> bool:
        """Upload one directory unless its local snapshot is unchanged."""
        with self._lock:
            if not local_dir.is_dir():
                return False
            snapshot = local_files(local_dir)
            key = (str(local_dir), remote)
            if not force and self._last_snapshots.get(key) == snapshot:
                return True
            ok = upload_directory(
                local_dir,
                remote,
                label,
                self.transfers,
                self.retries,
                quiet=quiet,
            )
            if not ok:
                return False
            if verify:
                verify_remote(remote, local_dir)
            self._last_snapshots[key] = snapshot
            return True

    def start(self) -> None:
        """Start periodic uploads when a positive interval is configured."""
        if self.interval <= 0:
            return
        log(f"checkpoint upload every {self.interval:g}s")
        self._thread = threading.Thread(target=self._loop, name="l16a-checkpoint", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Stop the periodic upload thread and wait briefly for an active upload."""
        self._stop_event.set()
        if self._thread is not None:
            self._thread.join(timeout=30.0)

    def _loop(self) -> None:
        while not self._stop_event.wait(self.interval):
            if not self.output_dir.is_dir():
                continue
            try:
                uploaded = self.upload(
                    self.output_dir,
                    self.remote_output,
                    "checkpoint upload",
                    quiet=True,
                )
            except Exception as error:
                log(f"checkpoint upload failed: {error}")
                continue
            if uploaded:
                log("checkpoint uploaded current output")


def matching_files(root: Path, includes: list[str]) -> list[str]:
    """Return relative paths under `root` that match one of `includes`."""
    names: list[str] = []
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        relative = path.relative_to(root).as_posix()
        if any(fnmatch.fnmatch(relative, pattern) for pattern in includes):
            names.append(relative)
    return sorted(names)


def copy_required_inputs(
    remote_source: str,
    staging: Path,
    includes: list[str],
    transfers: int,
    retries: int,
) -> None:
    """Download only the remote input files needed by the model work plan."""
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)
    remote_files = list_remote(remote_source)
    expected = {
        name: size
        for name, size in remote_files.items()
        if any(fnmatch.fnmatch(name, pattern) for pattern in includes)
    }
    if not expected:
        msg = f"no remote input files match {includes} under {remote_source}"
        raise FileNotFoundError(msg)
    log(f"copy required input {staging.name} ({', '.join(includes)})")
    subcommand = ["copy", remote_source, str(staging), "--size-only"]
    for pattern in includes:
        subcommand.extend(["--include", pattern])
    run(
        f"copy required input {staging.name}",
        rclone_command(subcommand, transfers, retries),
    )
    held = local_files(staging)
    missing = [name for name, size in expected.items() if held.get(name) != size]
    if missing:
        msg = f"remote input verification failed: {missing[0]} is missing or differs"
        raise RuntimeError(msg)
    for name in held:
        if name.startswith(("_atmos_work/", "_360ra_work/")):
            with suppress(OSError):
                os.utime(staging / name, None)


def materialize_model_input(staging: Path, destination: Path, includes: list[str]) -> None:
    """Expose only the staged input files needed by one model to audiost."""
    if destination.exists():
        shutil.rmtree(destination)
    destination.mkdir(parents=True)
    files = matching_files(staging, includes)
    if not files:
        msg = f"no staged input files match {includes}"
        raise FileNotFoundError(msg)
    for relative in files:
        source = staging / relative
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            target.symlink_to(source)
        except OSError:
            shutil.copy2(source, target)


def write_exit(exit_code: int) -> None:
    """Record the worker exit code for the local poller."""
    EXIT_FILE.write_text(str(exit_code), encoding="utf-8")


def parse_models(job: dict[str, object]) -> list[tuple[str, list[str], list[str]]]:
    """Parse each model entry from the uploaded job payload."""
    raw_models = cast(list[dict[str, object]], job["models"])
    models: list[tuple[str, list[str], list[str]]] = []
    for entry in raw_models:
        name = str(entry["name"])
        raw_stages = entry.get("stages")
        stages: list[str] = []
        if isinstance(raw_stages, list):
            stages = [str(item) for item in cast(list[object], raw_stages)]
        raw_includes = entry["includes"]
        includes: list[str] = []
        if isinstance(raw_includes, list):
            includes = [str(item) for item in cast(list[object], raw_includes)]
        if not includes:
            msg = f"model {name!r} has no input includes"
            raise ValueError(msg)
        models.append((name, includes, stages))
    return models


def checkpoint_model(  # noqa: PLR0913, PLR0917
    model: str,
    index: int,
    total: int,
    output_dir: Path,
    remote_output: str,
    uploader: CheckpointUploader,
) -> None:
    """Upload and verify one finished model after inference returns."""
    model_dir = output_dir / model
    if not model_dir.is_dir():
        return
    log(f"checkpoint uploading {model} ({index}/{total})")
    try:
        uploaded = uploader.upload(
            model_dir,
            f"{remote_output}/{model}",
            f"upload {model}",
            quiet=False,
            verify=True,
        )
    except Exception as error:
        log(f"checkpoint upload failed for {model}: {error}")
        return
    if uploaded:
        log(f"checkpoint uploaded {model} ({index}/{total})")
    else:
        log(f"checkpoint upload failed for {model}; continuing")


def run_models(  # noqa: PLR0913, PLR0917
    project: str,
    models: list[tuple[str, list[str], list[str]]],
    staging: Path,
    output_dir: Path,
    remote_output: str,
    uploader: CheckpointUploader,
) -> None:
    """Run audiost for every planned model and checkpoint each finished model."""
    input_project = AUDIOST / "input" / project
    for index, (model, includes, stages) in enumerate(models, start=1):
        materialize_model_input(staging, input_project, includes)
        stage_label = ", ".join(stages) if stages else "planned work"
        log(f"running audiost for {project} model {model} ({index}/{len(models)}; {stage_label})")
        run(
            f"audiost {project} {model}",
            [
                str(AUDIOST / VENV_PYTHON),
                "index.py",
                "--project",
                project,
                "--model-name",
                model,
            ],
            cwd=AUDIOST,
            env={"MPLBACKEND": "Agg"},
        )
        checkpoint_model(model, index, len(models), output_dir, remote_output, uploader)


def finalize_output(
    project: str, output_dir: Path, remote_output: str, uploader: CheckpointUploader
) -> None:
    """Upload and verify the complete project output after every model ends."""
    if not output_dir.is_dir():
        msg = f"audiost produced no output folder for {project}"
        raise FileNotFoundError(msg)
    log(f"uploading output {project}")
    uploaded = uploader.upload(
        output_dir,
        remote_output,
        "upload output",
        quiet=False,
        force=True,
    )
    if not uploaded:
        msg = f"upload output failed for {project}"
        raise RuntimeError(msg)
    log(f"verifying output {project}")
    verify_remote(remote_output, output_dir)
    log(f"done {project}")


def job_int(job: dict[str, object], key: str, default: int) -> int:
    """Read an integer setting from the job payload."""
    value = job.get(key, default)
    return int(value) if isinstance(value, int | float) else default


def job_float(job: dict[str, object], key: str, default: float) -> float:
    """Read a numeric setting from the job payload."""
    value = job.get(key, default)
    return float(value) if isinstance(value, int | float) else default


def main() -> int:
    """Run the remote job plan and return its exit code."""
    job = cast(dict[str, object], json.loads(JOB_FILE.read_text(encoding="utf-8")))
    project = str(job["project"])
    models = parse_models(job)
    all_includes = [str(item) for item in cast(list[object], job["includes"])]
    token = str(job["gh_token"])
    remote_root = str(job["remote"]).rstrip("/")
    transfers = job_int(job, "transfers", 12)
    retries = job_int(job, "retries", 3)
    checkpoint_interval = job_float(job, "checkpoint_interval", 120.0)

    if not RCLONE_CONFIG.is_file():
        msg = "rclone.conf was not uploaded to /content/rclone.conf"
        raise FileNotFoundError(msg)

    clone_repo(AUDIOST, "joseavilasg/audiost", token)
    clone_repo(
        AUDIOST / "Music-Source-Separation-Training",
        "joseavilasg/Music-Source-Separation-Training",
        token,
    )
    install_rclone()
    install_audiost()

    copy_to(f"{remote_root}/config.toml", AUDIOST, "copy config.toml", transfers, retries)
    copy_to(f"{remote_root}/ckpts", AUDIOST / "ckpts", "copy ckpts", transfers, retries)
    staging = CONTENT / "l16a_inputs" / project
    copy_required_inputs(
        f"{remote_root}/input/{project}", staging, all_includes, transfers, retries
    )

    output_dir = AUDIOST / "output" / project
    remote_output = f"{remote_root}/output/{project}"
    uploader = CheckpointUploader(
        output_dir, remote_output, transfers, retries, checkpoint_interval
    )
    try:
        uploader.start()
        run_models(project, models, staging, output_dir, remote_output, uploader)
    finally:
        uploader.stop()
    finalize_output(project, output_dir, remote_output, uploader)
    return 0


if __name__ == "__main__":
    exit_code = 0
    try:
        exit_code = main()
    except Exception as error:
        print(f"[l16a] ERROR: {error}", flush=True)  # noqa: T201
        exit_code = 1
    write_exit(exit_code)
    raise SystemExit(exit_code)
