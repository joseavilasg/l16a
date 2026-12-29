"""Colab API adapter that runs the separation worker in a T4 runtime."""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Sequence
from pathlib import Path
from typing import Any, cast

import fastcolab.extras  # noqa: F401  # pyright: ignore[reportMissingTypeStubs, reportUnusedImport]
import httpx
from fastcolab import Colab, outs_text  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]
from google.auth.transport.requests import Request  # pyright: ignore[reportMissingTypeStubs]
from google.oauth2.credentials import Credentials  # pyright: ignore[reportMissingTypeStubs]

from l16a.application.ports.separator import LogCallback
from l16a.domain.separation import ModelWork, SeparationPlan
from l16a.infra.settings import ColabSettings, RcloneSettings

COLAB_SCOPE = "https://www.googleapis.com/auth/colaboratory"
USERINFO_EMAIL_SCOPE = "https://www.googleapis.com/auth/userinfo.email"
OAUTH_SCOPES = [COLAB_SCOPE, "openid", USERINFO_EMAIL_SCOPE]
OAUTH_TOKEN_URI = "https://oauth2.googleapis.com/token"  # noqa: S105
TUNNEL_BASE = "https://colab.research.google.com"
KEEPALIVE_INTERVAL = 30.0
KEEPALIVE_TIMEOUT = 10.0
POLL_ERROR_LIMIT = 24
POLL_INTERVAL = 1.0
HEARTBEAT_INTERVAL = 5.0
WORKER_SOURCE = Path(__file__).with_name("colab_worker.py")
LAUNCH_CODE = (
    "import subprocess, sys\n"
    "with open('/content/l16a_job.log', 'w', encoding='utf-8') as log:\n"
    "    subprocess.Popen([sys.executable, '/content/l16a_worker.py'], "
    "stdout=log, stderr=subprocess.STDOUT, start_new_session=True)\n"
)
HEARTBEAT_CODE = (
    "from pathlib import Path\n"
    "_p = Path('/content/l16a_job.exit')\n"
    "print(_p.read_text(encoding='utf-8').strip() if _p.exists() else 'RUNNING')\n"
)


def _emit(on_log: LogCallback | None, message: str) -> None:
    """Send a progress line to the terminal callback when one is attached."""
    if on_log is not None:
        on_log(f"{message}\n")


class ColabSeparator:
    """Create a Colab runtime, upload the worker and stream its log."""

    def __init__(self, colab: ColabSettings, rclone: RcloneSettings) -> None:
        """Store the Colab credentials and rclone settings."""
        self._colab = colab
        self._rclone = rclone

    def separate(
        self,
        project: str,
        models: Sequence[ModelWork],
        on_log: LogCallback | None = None,
    ) -> None:
        """Run `project` on Colab and upload its output to the remote storage."""
        token = self._gh_token()
        rclone_config = self._rclone_config()
        _emit(on_log, "[l16a] connecting to Colab...")
        asyncio.run(self._run(project, tuple(models), token, rclone_config, on_log))

    def _gh_token(self) -> str:
        if self._colab.gh_token is None:
            msg = "missing colab.gh_token in l16a.toml"
            raise RuntimeError(msg)
        token = self._colab.gh_token.get_secret_value()
        if not token:
            msg = "empty colab.gh_token in l16a.toml"
            raise RuntimeError(msg)
        return token

    def _rclone_config(self) -> Path:
        config = self._rclone.config
        if config is None or not config.is_file():
            msg = f"rclone config not found: {config}"
            raise FileNotFoundError(msg)
        return config

    def _credentials(self) -> Any:  # noqa: ANN401
        client_id = self._colab.oauth_client_id
        if not client_id:
            msg = "missing colab.oauth_client_id in l16a.toml"
            raise RuntimeError(msg)
        if self._colab.oauth_client_secret is None or self._colab.refresh_token is None:
            msg = "missing Colab OAuth client secret or refresh token in l16a.toml"
            raise RuntimeError(msg)
        creds: Any = Credentials(
            token=None,
            refresh_token=self._colab.refresh_token.get_secret_value(),
            token_uri=OAUTH_TOKEN_URI,
            client_id=client_id,
            client_secret=self._colab.oauth_client_secret.get_secret_value(),
            scopes=OAUTH_SCOPES,
        )
        if not creds.valid:
            creds.refresh(Request())
        return creds

    def _job_payload(
        self, project: str, models: Sequence[ModelWork], token: str
    ) -> dict[str, object]:
        plan = SeparationPlan(audiost_project=project, models=tuple(models))
        return {
            "project": project,
            "models": [
                {
                    "name": work.model,
                    "stages": [stage.value for stage in work.stages],
                    "includes": list(work.input_patterns),
                }
                for work in models
            ],
            "includes": list(plan.input_patterns),
            "gh_token": token,
            "remote": self._rclone.remote,
            "transfers": self._rclone.transfers,
            "retries": self._rclone.retries,
            "checkpoint_interval": self._colab.checkpoint_interval,
        }

    async def _upload_job(
        self,
        runtime: Any,  # noqa: ANN401
        project: str,
        models: Sequence[ModelWork],
        token: str,
        rclone_config: Path,
    ) -> None:
        worker_source = WORKER_SOURCE.read_text(encoding="utf-8")
        await runtime.upload(worker_source, "content/l16a_worker.py")
        await runtime.upload(rclone_config.read_text(encoding="utf-8"), "content/rclone.conf")
        payload = json.dumps(self._job_payload(project, models, token))
        await runtime.upload(payload, "content/l16a_job.json")

    async def _stream_once(
        self,
        runtime: Any,  # noqa: ANN401
        offset: int,
        on_log: LogCallback | None,
        tail: str,
    ) -> tuple[str, int]:
        try:
            chunk, offset = await runtime.tail("content/l16a_job.log", offset=offset)
        except FileNotFoundError:
            chunk = ""
        if chunk:
            tail = (tail + chunk)[-4000:]
            if on_log is not None:
                on_log(chunk)
        return tail, offset

    async def _keepalive(self, creds: Any, endpoint: str) -> None:  # noqa: ANN401
        if not creds.valid:
            creds.refresh(Request())
        headers = {
            "Authorization": f"Bearer {creds.token}",
            "X-Colab-Tunnel": "Google",
            "X-Colab-Client-Agent": "colab-cli",
            "Accept": "application/json",
        }
        url = f"{TUNNEL_BASE}/tun/m/{endpoint}/keep-alive/"
        try:
            async with httpx.AsyncClient(timeout=KEEPALIVE_TIMEOUT) as client:
                await client.get(url, headers=headers, params={"authuser": "0"})
        except httpx.HTTPError:
            return

    async def _watch_worker(
        self,
        runtime: Any,  # noqa: ANN401
        creds: Any,  # noqa: ANN401
        project: str,
        on_log: LogCallback | None,
    ) -> None:
        endpoint = str(runtime.endpoint)
        _emit(on_log, "[l16a] launching worker...")
        await runtime.exec(LAUNCH_CODE, timeout=30)
        await self._keepalive(creds, endpoint)
        next_keepalive = time.monotonic() + KEEPALIVE_INTERVAL
        next_heartbeat = time.monotonic() + HEARTBEAT_INTERVAL
        offset = 0
        tail = ""
        consecutive_errors = 0
        while True:
            await asyncio.sleep(POLL_INTERVAL)
            try:
                tail, offset = await self._stream_once(runtime, offset, on_log, tail)
                now = time.monotonic()
                if now >= next_keepalive:
                    await self._keepalive(creds, endpoint)
                    next_keepalive = now + KEEPALIVE_INTERVAL
                if now < next_heartbeat:
                    consecutive_errors = 0
                    continue
                outputs = await runtime.exec(HEARTBEAT_CODE, timeout=30)
                next_heartbeat = now + HEARTBEAT_INTERVAL
            except Exception as error:
                consecutive_errors += 1
                if consecutive_errors >= POLL_ERROR_LIMIT:
                    detail = f"{type(error).__name__}: {str(error)[:200]}"
                    msg = f"Colab polling failed for {project}: {detail}"
                    raise RuntimeError(msg) from error
                continue
            consecutive_errors = 0
            status = str(outs_text(outputs)).strip()
            if status != "RUNNING":
                tail, offset = await self._stream_once(runtime, offset, on_log, tail)
                code = int(status)
                if code != 0:
                    detail = tail.strip()
                    msg = f"Colab separation failed for {project} with exit code {code}: {detail}"
                    raise RuntimeError(msg)
                return

    async def _run(
        self,
        project: str,
        models: Sequence[ModelWork],
        token: str,
        rclone_config: Path,
        on_log: LogCallback | None,
    ) -> None:
        colab_any: Any = cast(Any, Colab)
        creds = self._credentials()
        client: Any = await colab_any.connect(creds=creds, drive=False)
        runtime: Any = None
        created = False
        try:
            active = await client.runtimes()
            if active:
                runtime = await client.get(active[0].id)
                _emit(on_log, "[l16a] using active Colab runtime")
            else:
                _emit(on_log, f"[l16a] starting Colab runtime ({self._colab.gpu})...")
                runtime = await client.start(self._colab.gpu, high_mem=False, timeout=240)
                created = True
                _emit(on_log, "[l16a] runtime ready")
            _emit(on_log, "[l16a] uploading worker...")
            await self._upload_job(runtime, project, models, token, rclone_config)
            await self._watch_worker(runtime, creds, project, on_log)
        finally:
            if runtime is not None and created:
                await runtime.stop()
