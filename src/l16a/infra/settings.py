"""Settings loaded from `l16a.toml` and environment overrides."""

from pathlib import Path

from pydantic import BaseModel, Field, SecretStr
from pydantic_settings import (
    BaseSettings,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
    TomlConfigSettingsSource,
)


class PathsSettings(BaseModel):
    """Machine-local paths used by the external tools."""

    gomusic: str = "gomusic"
    gomusic_config: Path | None = None
    gomusic_dir: Path | None = None
    audiost_input: Path | None = None


class ColabSettings(BaseModel):
    """Google Colab API configuration and credentials."""

    oauth_client_id: str | None = None
    oauth_client_secret: SecretStr | None = None
    refresh_token: SecretStr | None = None
    gh_token: SecretStr | None = None
    gpu: str = "t4"


class Settings(BaseSettings):
    """Settings read from `l16a.toml`, the environment and an optional `.env`."""

    model_config = SettingsConfigDict(
        env_prefix="L16A_",
        env_nested_delimiter="__",
        env_file=".env",
        env_file_encoding="utf-8",
        toml_file="l16a.toml",
        extra="ignore",
    )

    paths: PathsSettings = Field(default_factory=PathsSettings)
    colab: ColabSettings = Field(default_factory=ColabSettings)

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        """Read `l16a.toml` after the environment, so variables override it."""
        return (
            init_settings,
            env_settings,
            dotenv_settings,
            TomlConfigSettingsSource(settings_cls),
            file_secret_settings,
        )
