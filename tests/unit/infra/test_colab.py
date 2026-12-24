"""Tests for the Colab adapter configuration checks."""

import pytest
from pydantic import SecretStr

from l16a.domain.separation import ModelWork, Stage
from l16a.infra.colab import ColabSeparator
from l16a.infra.settings import ColabSettings, RcloneSettings


def _separator(
    colab: ColabSettings | None = None,
    rclone: RcloneSettings | None = None,
) -> ColabSeparator:
    return ColabSeparator(
        colab or ColabSettings(),
        rclone or RcloneSettings(),
    )


def test_separate_requires_github_token() -> None:
    """A missing gh_token is reported before any network call."""
    with pytest.raises(RuntimeError, match="gh_token"):
        _separator().separate("project", [ModelWork("model", (Stage.STUDIO,))])


def test_separate_requires_rclone_config() -> None:
    """A missing rclone config is reported before any network call."""
    separator = _separator(ColabSettings(gh_token=SecretStr("token")))
    with pytest.raises(FileNotFoundError, match="rclone config"):
        separator.separate("project", [ModelWork("model", (Stage.STUDIO,))])


def test_credentials_require_oauth_fields() -> None:
    """Missing OAuth client fields produce a clear error."""
    separator = _separator()
    with pytest.raises(RuntimeError, match="oauth_client_id"):
        separator._credentials()  # pyright: ignore[reportPrivateUsage]

    separator = _separator(ColabSettings(oauth_client_id="client"))
    with pytest.raises(RuntimeError, match="client secret or refresh token"):
        separator._credentials()  # pyright: ignore[reportPrivateUsage]


def test_job_payload_carries_project_models_and_transfer_settings() -> None:
    """The uploaded job JSON describes each model's stages and input includes."""
    separator = _separator(
        rclone=RcloneSettings(remote="teldriveovh:audiost", transfers=4, retries=2)
    )
    models = (
        ModelWork("ModelA", (Stage.STUDIO,)),
        ModelWork("ModelB", (Stage.ATMOS, Stage.REALITY_AUDIO)),
    )

    payload = separator._job_payload("project", models, "secret")  # pyright: ignore[reportPrivateUsage]

    assert payload == {
        "project": "project",
        "models": [
            {"name": "ModelA", "stages": ["studio"], "includes": ["studio.*", "_studio_work/**"]},
            {
                "name": "ModelB",
                "stages": ["atmos", "360ra"],
                "includes": ["dolby.*", "_atmos_work/**", "360ra.*", "_360ra_work/**"],
            },
        ],
        "includes": [
            "studio.*",
            "_studio_work/**",
            "dolby.*",
            "_atmos_work/**",
            "360ra.*",
            "_360ra_work/**",
        ],
        "gh_token": "secret",
        "remote": "teldriveovh:audiost",
        "transfers": 4,
        "retries": 2,
        "checkpoint_interval": 120,
    }
