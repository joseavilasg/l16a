"""Worker executed inside a Colab runtime by `l16a separate`.

The file is uploaded verbatim to `/content/l16a_worker.py` and executed there,
so it must only depend on the Python standard library and the tools present in
a fresh Colab GPU runtime.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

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
            [uv, "pip", "install", "--python", VENV_PYTHON, "-r", "requirements.colab.txt"],
            cwd=AUDIOST,
            env=base_env,
        )


def rclone_command(subcommand: list[str], transfers: int, retries: int) -> list[str]:
    """Build one rclone invocation against the uploaded configuration."""
    return [
        str(RCLONE_BIN),
        *subcommand,
        "--config",
        str(RCLONE_CONFIG),
        "--stats",
        "1s",
        "--stats-one-line",
        "-v",
        "--transfers",
        str(transfers),
        "--checkers",
        "8",
        "--retries",
        str(retries),
    ]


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
        time.sleep(VERIFY_POLL_SECONDS)


def main() -> int:
    """Run the full remote job and return its exit code."""
    job = json.loads(JOB_FILE.read_text(encoding="utf-8"))
    project: str = job["project"]
    models: list[str] = list(job["models"])
    token: str = job["gh_token"]
    remote_root: str = str(job["remote"]).rstrip("/")
    transfers = int(job.get("transfers", 12))
    retries = int(job.get("retries", 3))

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

    copy_to(
        f"{remote_root}/config.toml",
        AUDIOST,
        "copy config.toml",
        transfers,
        retries,
    )
    copy_to(f"{remote_root}/ckpts", AUDIOST / "ckpts", "copy ckpts", transfers, retries)
    copy_to(
        f"{remote_root}/input/{project}",
        AUDIOST / "input" / project,
        f"copy input {project}",
        transfers,
        retries,
    )
    log("copy existing output")
    run(
        "copy existing output",
        rclone_command(
            [
                "copy",
                f"{remote_root}/output/{project}",
                str(AUDIOST / "output" / project),
                "--size-only",
            ],
            transfers,
            retries,
        ),
        check=False,
    )

    log(f"running audiost for {project}")
    run(
        f"audiost {project}",
        [
            str(AUDIOST / VENV_PYTHON),
            "index.py",
            "--project",
            project,
            "--model-name",
            ",".join(models),
        ],
        cwd=AUDIOST,
        env={"MPLBACKEND": "Agg"},
    )

    output_dir = AUDIOST / "output" / project
    log(f"uploading output {project}")
    remote_output = f"{remote_root}/output/{project}"
    run(
        "upload output",
        rclone_command(["copy", str(output_dir), remote_output, "--size-only"], transfers, retries),
    )
    verify_remote(remote_output, output_dir)
    log(f"done {project}")
    return 0


if __name__ == "__main__":
    exit_code = 0
    try:
        exit_code = main()
    except Exception as error:
        print(f"[l16a] ERROR: {error}", flush=True)  # noqa: T201
        exit_code = 1
    EXIT_FILE.write_text(str(exit_code), encoding="utf-8")
    sys.exit(exit_code)
