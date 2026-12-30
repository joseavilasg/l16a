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

    workspaces_in: Path = Path("in")
    workspaces_out: Path = Path("out")
    gomusic: str = "gomusic"
    gomusic_config: Path | None = None
    gomusic_dir: Path | None = None
    audiost_input: Path | None = None
    audiost_root: Path | None = None
    audiost_python: Path | None = None
    audiost_output: Path | None = None


class StorageSettings(BaseModel):
    """Local database storage configuration."""

    database: Path = Path("l16a.db")


class AudiostSettings(BaseModel):
    """Models and options used when audiost runs."""

    models: list[str] = Field(
        default_factory=lambda: ["BS-Rofo-SW-Fixed", "BS-Roformer-Resurrection"]
    )


class RcloneSettings(BaseModel):
    """The rclone executable and the remote storage root."""

    binary: str = "rclone"
    config: Path | None = None
    remote: str = "teldrive:audiost"
    transfers: int = 12
    retries: int = 3


class ColabSettings(BaseModel):
    """Google Colab API configuration and credentials."""

    oauth_client_id: str | None = None
    oauth_client_secret: SecretStr | None = None
    refresh_token: SecretStr | None = None
    gh_token: SecretStr | None = None
    gpu: str = "t4"
    checkpoint_interval: int = 120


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
    storage: StorageSettings = Field(default_factory=StorageSettings)
    audiost: AudiostSettings = Field(default_factory=AudiostSettings)
    rclone: RcloneSettings = Field(default_factory=RcloneSettings)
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
