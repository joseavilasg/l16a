"""Load and save an album manifest in YAML."""

import os
import tempfile
from collections.abc import Callable
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from l16a.domain.album import Album, Track, TrackSource, TrackSources, TrackVersion
from l16a.domain.thumbnail import ThumbnailLabel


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
    project: str | None = None
    sources: _SourcesSchema | None = None
    versions: list[_VersionSchema] = Field(default_factory=_empty_versions)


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
        try:
            return Album(
                artist=schema.artist,
                title=schema.album,
                year=schema.year,
                cover=_existing_file(base, schema.cover, "cover"),
                tracks=tuple(_track_from_schema(base, track) for track in schema.tracks),
            )
        except ValueError as error:
            msg = f"invalid album manifest {path.name}: {error}"
            raise ValueError(msg) from error


def _track_from_schema(base: Path, track: _TrackSchema) -> Track:
    return Track(
        number=track.number,
        title=track.title,
        project=track.project,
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


class YamlManifestWriter:
    """Write an album manifest in YAML."""

    def save(self, path: Path, album: Album) -> None:
        """Persist `album` at `path` with paths relative to the manifest folder."""
        data = _album_to_dict(album, path.parent)
        safe_dump: Callable[..., str] = yaml.safe_dump  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]
        text = safe_dump(data, sort_keys=False, allow_unicode=True, default_flow_style=False)
        descriptor, temporary = tempfile.mkstemp(
            dir=path.parent,
            prefix=".album-",
            suffix=".tmp",
        )
        temporary_path = Path(temporary)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(text)
            temporary_path.replace(path)
        except OSError:
            temporary_path.unlink(missing_ok=True)
            raise


def _album_to_dict(album: Album, base: Path) -> dict[str, object]:
    return {
        "artist": album.artist,
        "album": album.title,
        "year": album.year,
        "cover": _portable_path(base, album.cover),
        "tracks": [_track_to_dict(track, base) for track in album.tracks],
    }


def _track_to_dict(track: Track, base: Path) -> dict[str, object]:
    data: dict[str, object] = {"number": track.number, "title": track.title}
    if track.project is not None:
        data["project"] = track.project
    sources = _sources_to_dict(track.sources)
    if sources:
        data["sources"] = sources
    if track.versions:
        data["versions"] = [
            {"label": version.label.value, "audio": _portable_path(base, version.audio)}
            for version in track.versions
        ]
    return data


def _sources_to_dict(sources: TrackSources) -> dict[str, object]:
    data: dict[str, object] = {}
    if sources.studio is not None:
        data["studio"] = _source_to_dict(sources.studio)
    if sources.atmos is not None:
        data["atmos"] = _source_to_dict(sources.atmos)
    if sources.sony_360ra is not None:
        data["360ra"] = _source_to_dict(sources.sony_360ra)
    return data


def _source_to_dict(source: TrackSource) -> dict[str, str]:
    return {"provider": source.provider, "id": source.id}


def _portable_path(base: Path, value: Path) -> str:
    if not value.is_absolute():
        return value.as_posix()
    try:
        return value.relative_to(base).as_posix()
    except ValueError:
        return str(value)
