"""Gomusic source catalog adapter."""

from __future__ import annotations

import json
from typing import TypeVar

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from l16a.domain.source_catalog import (
    ProviderCapability,
    ProviderSearchState,
    ProviderSearchStatus,
    SearchQuality,
    SourceAlbum,
    SourceAlbumTrack,
    SourceCatalogError,
    SourceSearchCandidate,
    SourceSearchReport,
)
from l16a.infra.gomusic import GomusicConfig
from l16a.infra.process import CommandOutput, CommandRunner, SubprocessRunner

GOMUSIC_COMMAND_TIMEOUT_SECONDS = 45.0


class _ProviderCapabilitiesSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    variants: list[str] = Field(default_factory=list)
    quality: list[str] = Field(default_factory=list)


class _ProviderSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str
    name: str
    available: bool
    reason: str = ""
    subscription: str = ""
    capabilities: _ProviderCapabilitiesSchema


def _empty_provider_schemas() -> list[_ProviderSchema]:
    return []


class _ProvidersResponseSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    providers: list[_ProviderSchema] = Field(default_factory=_empty_provider_schemas)


class _QualitySchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    format: str = ""
    bitrate: int = 0
    sample_rate: float = Field(default=0, alias="sampleRate")
    bit_depth: int = Field(default=0, alias="bitDepth")
    codec: str = ""

    def to_domain(self) -> SearchQuality:
        """Convert the API quality payload to its domain value."""
        return SearchQuality(
            format=self.format,
            bitrate=self.bitrate,
            sample_rate=self.sample_rate,
            bit_depth=self.bit_depth,
            codec=self.codec,
        )


class _ProviderStatusSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str
    name: str = ""
    status: ProviderSearchState
    reason: str = ""
    subscription: str = ""
    variants: list[str] = Field(default_factory=list)
    quality: list[str] = Field(default_factory=list)


class _SearchResultSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    provider: str
    kind: str
    id: str
    title: str
    artists: list[str] = Field(default_factory=list)
    album: str = ""
    album_id: str = Field(default="", alias="albumId")
    upc: str = ""
    isrc: str = ""
    track_count: int = Field(default=0, alias="trackCount")
    track_number: int = Field(default=0, alias="trackNumber")
    duration_ms: int = Field(default=0, alias="durationMs")
    variant: str = ""
    explicit: bool = False
    quality: _QualitySchema | None = None
    url: str = ""


def _empty_provider_statuses() -> list[_ProviderStatusSchema]:
    return []


def _empty_search_results() -> list[_SearchResultSchema]:
    return []


class _SearchResponseSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    providers: list[_ProviderStatusSchema] = Field(default_factory=_empty_provider_statuses)
    results: list[_SearchResultSchema] = Field(default_factory=_empty_search_results)


class _AlbumTrackSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    number: int
    disc: int = 0
    id: str
    title: str
    artists: list[str] = Field(default_factory=list)
    duration_ms: int = Field(default=0, alias="durationMs")
    isrc: str = ""
    explicit: bool = False
    variant: str = ""
    quality: _QualitySchema | None = None
    url: str = ""


def _empty_album_tracks() -> list[_AlbumTrackSchema]:
    return []


class _AlbumResponseSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    provider: str
    id: str
    title: str
    artist: str = ""
    upc: str = ""
    year: int = 0
    cover_url: str = Field(default="", alias="coverUrl")
    variant: str = ""
    explicit: bool = False
    quality: _QualitySchema | None = None
    url: str = ""
    tracks: list[_AlbumTrackSchema] = Field(default_factory=_empty_album_tracks)


class _ErrorDetailSchema(BaseModel):
    message: str = ""


class _ErrorEnvelopeSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    error: _ErrorDetailSchema | None = None


class GomusicSourceCatalog:
    """Query gomusic's headless API for providers, search and albums."""

    def __init__(
        self,
        config: GomusicConfig | None = None,
        runner: CommandRunner | None = None,
    ) -> None:
        """Store the executable configuration and the command runner."""
        self._config = config if config is not None else GomusicConfig()
        self._runner = (
            runner
            if runner is not None
            else SubprocessRunner(timeout=GOMUSIC_COMMAND_TIMEOUT_SECONDS)
        )

    def providers(self) -> tuple[ProviderCapability, ...]:
        """Return every provider with its login and quality capabilities."""
        schema = self._run(
            ["api", "providers"],
            None,
            _ProvidersResponseSchema,
        )
        return tuple(
            ProviderCapability(
                id=provider.id,
                name=provider.name,
                available=provider.available,
                reason=provider.reason,
                subscription=provider.subscription,
                variants=tuple(provider.capabilities.variants),
                qualities=tuple(provider.capabilities.quality),
            )
            for provider in schema.providers
        )

    def search(
        self,
        query: str,
        kind: str = "track",
        providers: tuple[str, ...] = (),
        page: int = 0,
        limit: int = 20,
    ) -> SourceSearchReport:
        """Search candidates across the requested or all providers."""
        payload: dict[str, object] = {
            "query": query,
            "type": kind,
            "page": page,
            "limit": limit,
        }
        if providers:
            payload["providers"] = list(providers)
        schema = self._run(
            ["api", "search"],
            json.dumps(payload),
            _SearchResponseSchema,
        )
        return SourceSearchReport(
            providers=tuple(
                ProviderSearchStatus(
                    id=item.id,
                    status=item.status,
                    reason=item.reason,
                    name=item.name,
                    subscription=item.subscription,
                    variants=tuple(item.variants),
                    qualities=tuple(item.quality),
                )
                for item in schema.providers
            ),
            results=tuple(
                SourceSearchCandidate(
                    provider=item.provider,
                    kind=item.kind,
                    id=item.id,
                    title=item.title,
                    artists=tuple(item.artists),
                    album=item.album,
                    album_id=item.album_id,
                    upc=item.upc,
                    isrc=item.isrc,
                    track_count=item.track_count,
                    track_number=item.track_number,
                    duration_ms=item.duration_ms,
                    variant=item.variant,
                    explicit=item.explicit,
                    quality=item.quality.to_domain() if item.quality is not None else None,
                    url=item.url,
                )
                for item in schema.results
            ),
        )

    def album(self, provider: str, album_id: str, variant: str) -> SourceAlbum:
        """Return one album and its normalized tracklist."""
        payload = {"provider": provider, "id": album_id, "variant": variant}
        schema = self._run(
            ["api", "album"],
            json.dumps(payload),
            _AlbumResponseSchema,
        )
        return _album_from_schema(schema)

    def _run(
        self,
        arguments: list[str],
        stdin: str | None,
        schema: type[_SchemaT],
    ) -> _SchemaT:
        command = [*self._base_arguments(), *arguments]
        output = self._runner.run(
            command,
            stdin=stdin,
            cwd=self._config.resolved_working_dir(),
        )
        if output.returncode != 0:
            msg = _command_error(output, command[0])
            raise SourceCatalogError(msg)
        if not output.stdout.strip():
            msg = "gomusic returned an empty response"
            raise SourceCatalogError(msg)
        try:
            return schema.model_validate_json(output.stdout)
        except ValidationError as error:
            msg = f"invalid gomusic {arguments[1] if len(arguments) > 1 else 'api'} output: {error}"
            raise SourceCatalogError(msg) from error

    def _base_arguments(self) -> list[str]:
        arguments = [self._config.executable]
        if self._config.config is not None:
            arguments.extend(["-c", str(self._config.config)])
        return arguments


def _album_from_schema(schema: _AlbumResponseSchema) -> SourceAlbum:
    return SourceAlbum(
        provider=schema.provider,
        id=schema.id,
        title=schema.title,
        artist=schema.artist,
        upc=schema.upc,
        year=schema.year,
        cover_url=schema.cover_url,
        variant=schema.variant,
        explicit=schema.explicit,
        quality=schema.quality.to_domain() if schema.quality is not None else None,
        url=schema.url,
        tracks=tuple(
            SourceAlbumTrack(
                number=track.number,
                disc=track.disc,
                id=track.id,
                title=track.title,
                artists=tuple(track.artists),
                duration_ms=track.duration_ms,
                isrc=track.isrc,
                explicit=track.explicit,
                variant=track.variant,
                quality=track.quality.to_domain() if track.quality is not None else None,
                url=track.url,
            )
            for track in schema.tracks
        ),
    )


_SchemaT = TypeVar("_SchemaT", bound=BaseModel)


def _command_error(output: CommandOutput, program: str) -> str:
    message = _error_message(output.stdout)
    if message:
        return message
    detail = output.stderr.strip() or output.stdout.strip()
    if detail:
        return detail
    return f"{program} exited with code {output.returncode}"


def _error_message(stdout: str) -> str:
    text = stdout.strip()
    if not text:
        return ""
    try:
        envelope = _ErrorEnvelopeSchema.model_validate_json(text)
    except ValidationError:
        return ""
    if envelope.error is None:
        return ""
    return envelope.error.message
