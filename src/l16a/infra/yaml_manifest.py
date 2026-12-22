"""Load an album manifest from YAML."""

from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from l16a.domain.album import Album, Track, TrackVersion
from l16a.domain.thumbnail import ThumbnailLabel


class _VersionSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: ThumbnailLabel
    audio: Path


class _TrackSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    number: int = Field(ge=1)
    title: str
    versions: list[_VersionSchema] = Field(min_length=1)


class _AlbumSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    artist: str
    album: str
    year: int
    cover: Path
    tracks: list[_TrackSchema] = Field(min_length=1)


class YamlManifestLoader:
    """Read an album manifest written in YAML."""

    def load(self, path: Path) -> Album:
        """Return the album described by `path`, with paths resolved from its folder."""
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        try:
            schema = _AlbumSchema.model_validate(data)
        except ValidationError as error:
            msg = f"invalid album manifest {path.name}: {error}"
            raise ValueError(msg) from error

        base = path.parent
        return Album(
            artist=schema.artist,
            title=schema.album,
            year=schema.year,
            cover=_existing_file(base, schema.cover, "cover"),
            tracks=tuple(
                Track(
                    number=track.number,
                    title=track.title,
                    versions=tuple(
                        TrackVersion(
                            label=version.label,
                            audio=_existing_file(base, version.audio, "audio"),
                        )
                        for version in track.versions
                    ),
                )
                for track in schema.tracks
            ),
        )


def _existing_file(base: Path, value: Path, kind: str) -> Path:
    resolved = value if value.is_absolute() else base / value
    if not resolved.is_file():
        msg = f"{kind} file not found: {resolved}"
        raise ValueError(msg)
    return resolved
