"""Load legacy workspace manifests in YAML."""

from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from l16a.domain.thumbnail import ThumbnailLabel
from l16a.domain.workspace import (
    Track,
    TrackSource,
    TrackSources,
    TrackVersion,
    Workspace,
)


class _VersionSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: ThumbnailLabel
    audio: Path


class _SourceSchema(BaseModel):
    model_config = ConfigDict(extra="forbid", coerce_numbers_to_str=True)

    provider: str = Field(min_length=1)
    id: str = Field(min_length=1)


class _SourcesSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    studio: _SourceSchema | None = None
    atmos: _SourceSchema | None = None
    sony_360ra: _SourceSchema | None = Field(default=None, alias="360ra")


def _empty_versions() -> list[_VersionSchema]:
    return []


class _TrackSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    number: int = Field(ge=1)
    title: str
    artist: str
    album: str
    year: int = Field(gt=0)
    cover: Path
    audiost_project: str | None = None
    sources: _SourcesSchema | None = None
    versions: list[_VersionSchema] = Field(default_factory=_empty_versions)


def _empty_tracks() -> list[_TrackSchema]:
    return []


class _WorkspaceSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    tracks: list[_TrackSchema] = Field(default_factory=_empty_tracks)


class YamlManifestLoader:
    """Read a workspace manifest written in YAML."""

    def load(self, path: Path) -> Workspace:
        """Return the workspace described by `path`, with paths resolved from its folder."""
        try:
            data = yaml.safe_load(path.read_text(encoding="utf-8"))
        except yaml.YAMLError as error:
            msg = f"invalid workspace manifest {path.name}: {error}"
            raise ValueError(msg) from error
        try:
            schema = _WorkspaceSchema.model_validate(data)
        except ValidationError as error:
            msg = f"invalid workspace manifest {path.name}: {error}"
            raise ValueError(msg) from error

        base = path.parent
        try:
            return Workspace(
                name=schema.name,
                tracks=tuple(_track_from_schema(base, track) for track in schema.tracks),
            )
        except ValueError as error:
            msg = f"invalid workspace manifest {path.name}: {error}"
            raise ValueError(msg) from error


def _track_from_schema(base: Path, track: _TrackSchema) -> Track:
    return Track(
        number=track.number,
        title=track.title,
        artist=track.artist,
        album=track.album,
        year=track.year,
        cover=_existing_file(base, track.cover, "cover"),
        audiost_project=track.audiost_project,
        sources=_sources_from_schema(track.sources),
        versions=tuple(
            TrackVersion(
                label=version.label,
                audio=_existing_file(base, version.audio, "audio"),
            )
            for version in track.versions
        ),
    )


def _sources_from_schema(schema: _SourcesSchema | None) -> TrackSources:
    if schema is None:
        return TrackSources()
    return TrackSources(
        studio=_source_from_schema(schema.studio),
        atmos=_source_from_schema(schema.atmos),
        sony_360ra=_source_from_schema(schema.sony_360ra),
    )


def _source_from_schema(schema: _SourceSchema | None) -> TrackSource | None:
    if schema is None:
        return None
    return TrackSource(provider=schema.provider, id=schema.id)


def _existing_file(base: Path, value: Path, kind: str) -> Path:
    resolved = value if value.is_absolute() else base / value
    if not resolved.is_file():
        msg = f"{kind} file not found: {resolved}"
        raise ValueError(msg)
    return resolved
