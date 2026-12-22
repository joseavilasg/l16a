"""Tests for the environment-driven settings."""

from pathlib import Path

import pytest

from l16a.infra.settings import Settings


def test_settings_defaults(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Without environment variables the executable is looked up on PATH."""
    monkeypatch.chdir(tmp_path)
    for name in (
        "L16A_GOMUSIC",
        "L16A_GOMUSIC_CONFIG",
        "L16A_GOMUSIC_DIR",
        "L16A_AUDIOST_INPUT",
    ):
        monkeypatch.delenv(name, raising=False)

    settings = Settings()

    assert settings.gomusic == "gomusic"
    assert settings.gomusic_config is None
    assert settings.gomusic_dir is None
    assert settings.audiost_input is None


def test_settings_read_prefixed_environment(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """L16A_ variables configure gomusic and the audiost input directory."""
    monkeypatch.chdir(tmp_path)
    config = tmp_path / "config.toml"
    input_dir = tmp_path / "input"
    monkeypatch.setenv("L16A_GOMUSIC", "custom-gomusic")
    monkeypatch.setenv("L16A_GOMUSIC_CONFIG", str(config))
    monkeypatch.setenv("L16A_GOMUSIC_DIR", str(tmp_path / "gomusic"))
    monkeypatch.setenv("L16A_AUDIOST_INPUT", str(input_dir))

    settings = Settings()

    assert settings.gomusic == "custom-gomusic"
    assert settings.gomusic_config == config
    assert settings.gomusic_dir == tmp_path / "gomusic"
    assert settings.audiost_input == input_dir
