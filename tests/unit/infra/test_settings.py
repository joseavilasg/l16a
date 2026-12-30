"""Tests for the TOML and environment-driven settings."""

from pathlib import Path

import pytest

from l16a.infra.settings import Settings

ENV_NAMES = (
    "L16A_PATHS__GOMUSIC",
    "L16A_PATHS__GOMUSIC_CONFIG",
    "L16A_PATHS__GOMUSIC_DIR",
    "L16A_PATHS__AUDIOST_INPUT",
    "L16A_PATHS__AUDIOST_OUTPUT",
    "L16A_STORAGE__DATABASE",
    "L16A_RCLONE__BINARY",
    "L16A_RCLONE__REMOTE",
    "L16A_COLAB__OAUTH_CLIENT_ID",
    "L16A_COLAB__OAUTH_CLIENT_SECRET",
    "L16A_COLAB__REFRESH_TOKEN",
    "L16A_COLAB__GH_TOKEN",
    "L16A_COLAB__GPU",
)


def _clear_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ENV_NAMES:
        monkeypatch.delenv(name, raising=False)


def _write_config(tmp_path: Path) -> None:
    (tmp_path / "l16a.toml").write_text(
        """\
[paths]
workspaces_in = 'workspaces-in'
workspaces_out = 'workspaces-out'
gomusic = 'gomusic.exe'
gomusic_config = 'gomusic.toml'
gomusic_dir = 'gomusic-dir'
audiost_input = 'audiost-input'

[storage]
database = 'custom.db'

[colab]
oauth_client_id = 'client-id'
oauth_client_secret = 'client-secret'
refresh_token = 'refresh-token'
gh_token = 'gh-token'
gpu = 'l4'
""",
        encoding="utf-8",
    )


def test_settings_defaults(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Without a config file or environment variables the defaults apply."""
    monkeypatch.chdir(tmp_path)
    _clear_env(monkeypatch)

    settings = Settings()

    assert settings.paths.workspaces_in == Path("in")
    assert settings.paths.workspaces_out == Path("out")
    assert settings.paths.gomusic == "gomusic"
    assert settings.paths.gomusic_config is None
    assert settings.paths.gomusic_dir is None
    assert settings.paths.audiost_input is None
    assert settings.storage.database == Path("l16a.db")
    assert settings.colab.oauth_client_id is None
    assert settings.colab.oauth_client_secret is None
    assert settings.colab.refresh_token is None
    assert settings.colab.gh_token is None
    assert settings.colab.gpu == "t4"


def test_settings_read_l16a_toml(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """The repo `l16a.toml` supplies paths, Colab settings and secrets."""
    monkeypatch.chdir(tmp_path)
    _clear_env(monkeypatch)
    _write_config(tmp_path)

    settings = Settings()

    assert settings.paths.workspaces_in == Path("workspaces-in")
    assert settings.paths.workspaces_out == Path("workspaces-out")
    assert settings.paths.gomusic == "gomusic.exe"
    assert settings.paths.gomusic_config == Path("gomusic.toml")
    assert settings.paths.gomusic_dir == Path("gomusic-dir")
    assert settings.paths.audiost_input == Path("audiost-input")
    assert settings.storage.database == Path("custom.db")
    assert settings.colab.oauth_client_id == "client-id"
    assert settings.colab.oauth_client_secret is not None
    assert settings.colab.oauth_client_secret.get_secret_value() == "client-secret"
    assert settings.colab.refresh_token is not None
    assert settings.colab.refresh_token.get_secret_value() == "refresh-token"
    assert settings.colab.gh_token is not None
    assert settings.colab.gh_token.get_secret_value() == "gh-token"
    assert settings.colab.gpu == "l4"


def test_settings_secrets_are_not_exposed_in_repr(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Secret values stay hidden when the settings are printed."""
    monkeypatch.chdir(tmp_path)
    _clear_env(monkeypatch)
    _write_config(tmp_path)

    rendered = repr(Settings())

    assert "client-secret" not in rendered
    assert "refresh-token" not in rendered
    assert "gh-token" not in rendered


def test_settings_environment_overrides_toml(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Environment variables win over values from `l16a.toml`."""
    monkeypatch.chdir(tmp_path)
    _clear_env(monkeypatch)
    _write_config(tmp_path)
    monkeypatch.setenv("L16A_PATHS__GOMUSIC", "from-env")
    monkeypatch.setenv("L16A_PATHS__AUDIOST_INPUT", str(tmp_path / "env-input"))
    monkeypatch.setenv("L16A_COLAB__GPU", "a100")

    settings = Settings()

    assert settings.paths.gomusic == "from-env"
    assert settings.paths.audiost_input == tmp_path / "env-input"
    assert settings.colab.gpu == "a100"
    assert settings.paths.gomusic_config == Path("gomusic.toml")


def test_settings_environment_works_without_the_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Flat nested variables configure the settings when there is no TOML."""
    monkeypatch.chdir(tmp_path)
    _clear_env(monkeypatch)
    config = tmp_path / "config.toml"
    monkeypatch.setenv("L16A_PATHS__GOMUSIC", "custom-gomusic")
    monkeypatch.setenv("L16A_PATHS__GOMUSIC_CONFIG", str(config))
    monkeypatch.setenv("L16A_PATHS__GOMUSIC_DIR", str(tmp_path / "gomusic"))
    monkeypatch.setenv("L16A_PATHS__AUDIOST_INPUT", str(tmp_path / "input"))

    settings = Settings()

    assert settings.paths.gomusic == "custom-gomusic"
    assert settings.paths.gomusic_config == config
    assert settings.paths.gomusic_dir == tmp_path / "gomusic"
    assert settings.paths.audiost_input == tmp_path / "input"


def test_settings_read_audiost_and_rclone_sections(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """The new TOML tables configure audiost, rclone and their paths."""
    monkeypatch.chdir(tmp_path)
    _clear_env(monkeypatch)
    (tmp_path / "l16a.toml").write_text(
        """[paths]
audiost_root = 'audiost'
audiost_python = 'python.exe'
audiost_output = 'out'

[audiost]
models = ['One', 'Two']

[rclone]
binary = 'rclone.exe'
config = 'rclone.conf'
remote = 'teldriveovh:audiost'
transfers = 4
retries = 2
""",
        encoding="utf-8",
    )

    settings = Settings()

    assert settings.paths.audiost_root == Path("audiost")
    assert settings.paths.audiost_python == Path("python.exe")
    assert settings.paths.audiost_output == Path("out")
    assert settings.audiost.models == ["One", "Two"]
    assert settings.rclone.binary == "rclone.exe"
    assert settings.rclone.remote == "teldriveovh:audiost"
    assert settings.rclone.transfers == 4
    assert settings.rclone.retries == 2
