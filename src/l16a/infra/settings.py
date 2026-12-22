"""Environment-driven settings for external tools."""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Local settings read from the environment and an optional `.env` file."""

    model_config = SettingsConfigDict(
        env_prefix="L16A_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    gomusic: str = "gomusic"
    gomusic_config: Path | None = None
    gomusic_dir: Path | None = None
    audiost_input: Path | None = None
