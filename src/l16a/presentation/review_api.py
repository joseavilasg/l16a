"""FastAPI application for the local review workspace."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from l16a.application.ports.audio_subtractor import AudioSubtractor, SubtractionAudio
from l16a.application.ports.manifest_loader import ManifestLoader
from l16a.application.ports.review_catalog import ReviewCatalogPort
from l16a.application.ports.review_store import ReviewStorePort
from l16a.application.use_cases.set_final_version import SetFinalVersion
from l16a.domain.album import Album
from l16a.domain.review import (
    REVIEW_STATE_VERSION,
    AlbumSummary,
    ReviewCatalog,
    ReviewComment,
    ReviewFile,
    ReviewState,
    ReviewVariantState,
    ReviewWorkspace,
    ReviewWorkspaceRow,
)
from l16a.domain.subtraction import SubtractionExpression, SubtractionTermError
from l16a.infra.settings import Settings

MANIFEST_NAME: Final = "album.yaml"
ALBUM_MANIFEST_NOT_FOUND: Final = "album manifest not found"
AUDIO_MP4: Final = "audio/mp4"
MEDIA_TYPES: Final[dict[str, str]] = {
    ".wav": "audio/wav",
    ".flac": "audio/flac",
    ".mp3": "audio/mpeg",
    ".m4a": AUDIO_MP4,
    ".mp4": AUDIO_MP4,
    ".mhas": AUDIO_MP4,
}
ALBUM_ERROR_RESPONSES: Final[dict[int | str, dict[str, object]]] = {
    400: {"description": "Invalid album slug."},
    404: {"description": "Album manifest not found."},
    422: {"description": "Invalid album manifest or review state."},
}
CATALOG_ERROR_RESPONSES: Final[dict[int | str, dict[str, object]]] = {
    400: {"description": "Invalid project or file id."},
    404: {"description": "Project or file not found."},
}
SUBTRACTION_ERROR_RESPONSES: Final[dict[int | str, dict[str, object]]] = {
    404: {"description": "Subtraction result or audio source not found."},
    422: {"description": "Invalid subtraction expression or audio source."},
}


class ReviewArtifactSchema(BaseModel):
    """Artifact manifest metadata attached to one audio file."""

    stage: str | None
    op: str | None
    source: str | None
    channels: list[str]
    channel_count: int | None
    model: str | None
    recipe: dict[str, object] | None


class ReviewFileSchema(BaseModel):
    """One audio file returned to the review workspace."""

    id: str
    name: str
    relative_path: str
    area: str
    size_bytes: int
    channels: int | None
    artifact: ReviewArtifactSchema | None


class CatalogSchema(BaseModel):
    """All input and output audio files of one project."""

    project: str
    inputs: list[ReviewFileSchema]
    outputs: list[ReviewFileSchema]


class SubtractionRequestSchema(BaseModel):
    """Positive and negative term ids for one temporary subtraction."""

    model_config = ConfigDict(extra="forbid")

    add: list[str]
    subtract: list[str]


class SubtractionResultSchema(BaseModel):
    """Metadata of one computed temporary subtraction."""

    id: str
    duration_seconds: float
    sample_rate: int
    channels: int
    audio_url: str


class VersionSchema(BaseModel):
    """One release version declared in the album manifest."""

    label: str
    audio: str


class TrackSchema(BaseModel):
    """One track returned by the album endpoint."""

    number: int
    title: str
    project: str
    versions: list[VersionSchema]


class AlbumSchema(BaseModel):
    """Album metadata and its tracks for the review UI."""

    slug: str
    artist: str
    album: str
    year: int
    cover: str
    tracks: list[TrackSchema]


class AlbumSummarySchema(BaseModel):
    """Compact album entry for the album picker."""

    slug: str
    artist: str
    album: str
    year: int
    track_count: int


class ReviewCommentSchema(BaseModel):
    """One review comment in the album review file."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    time_seconds: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    text: str = Field(min_length=1)
    track: str | None = None

    @field_validator("text")
    @classmethod
    def _text_has_content(cls, value: str) -> str:
        if not value.strip():
            msg = "comment text cannot be blank"
            raise ValueError(msg)
        return value

    @field_validator("track")
    @classmethod
    def _track_has_content(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            msg = "comment track cannot be blank"
            raise ValueError(msg)
        return value


class ReviewWorkspaceRowSchema(BaseModel):
    """One track row stored inside a saved workspace."""

    model_config = ConfigDict(extra="forbid")

    file_id: str = Field(min_length=1)
    mute: bool = False
    solo: bool = False
    gain: float = Field(default=0.0, ge=-36.0, le=36.0, allow_inf_nan=False)
    balance: float = Field(default=0.0, ge=-100.0, le=100.0, allow_inf_nan=False)

    @model_validator(mode="after")
    def _solo_and_mute_are_exclusive(self) -> Self:
        if self.mute and self.solo:
            msg = "a workspace row cannot be both mute and solo"
            raise ValueError(msg)
        return self


class ReviewWorkspaceSchema(BaseModel):
    """A named workspace saved for one variant."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    rows: list[ReviewWorkspaceRowSchema] = Field(default_factory=list[ReviewWorkspaceRowSchema])

    @field_validator("name")
    @classmethod
    def _name_has_content(cls, value: str) -> str:
        if not value.strip():
            msg = "workspace name cannot be blank"
            raise ValueError(msg)
        return value


class ReviewVariantStateSchema(BaseModel):
    """Review state stored for one variant of a track."""

    model_config = ConfigDict(extra="forbid")

    comments: list[ReviewCommentSchema] = Field(default_factory=list[ReviewCommentSchema])
    workspaces: list[ReviewWorkspaceSchema] = Field(default_factory=list[ReviewWorkspaceSchema])


class ReviewTrackStateSchema(BaseModel):
    """Review state stored for one track project."""

    model_config = ConfigDict(extra="forbid")

    variants: dict[str, ReviewVariantStateSchema] = Field(default_factory=dict)


class FinalVersionSchema(BaseModel):
    """Payload that sets or clears the final version of a track variant."""

    model_config = ConfigDict(extra="forbid")

    variant: str = Field(min_length=1)
    file_id: str | None = None


class ReviewStateSchema(BaseModel):
    """Review state stored for one album."""

    model_config = ConfigDict(extra="forbid")

    version: int = REVIEW_STATE_VERSION
    tracks: dict[str, ReviewTrackStateSchema] = Field(default_factory=dict)

    @field_validator("version")
    @classmethod
    def _supported_version(cls, value: int) -> int:
        if value != REVIEW_STATE_VERSION:
            msg = f"unsupported review state version: {value}"
            raise ValueError(msg)
        return value


@dataclass(frozen=True, slots=True)
class ReviewServices:
    """Ports and use cases required by the review API."""

    catalog: ReviewCatalogPort
    manifest_loader: ManifestLoader
    review_store: ReviewStorePort
    set_final_version: SetFinalVersion
    subtractor: AudioSubtractor


def create_review_app(
    settings: Settings,
    services: ReviewServices,
    static_dir: Path | None = None,
) -> FastAPI:
    """Build the review API and optionally serve the built web frontend."""
    app = FastAPI(title="l16a review", version="0.1.0")
    _register_routes(app, settings, services)
    if static_dir is not None and static_dir.is_dir():
        _register_frontend_routes(app, static_dir)
    return app


def _register_frontend_routes(app: FastAPI, static_dir: Path) -> None:
    """Serve the built frontend and its SPA deep-link fallback."""
    index = static_dir / "index.html"
    assets = static_dir / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/", include_in_schema=False)
    def serve_index() -> FileResponse:
        return FileResponse(index)

    @app.get("/{path:path}", include_in_schema=False)
    def serve_spa(path: str) -> FileResponse:
        if path == "api" or path.startswith("api/") or path.startswith("assets/"):
            raise HTTPException(status_code=404, detail="not found")
        candidate = (static_dir / path).resolve()
        if candidate.is_relative_to(static_dir.resolve()) and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(index)


def _register_routes(app: FastAPI, settings: Settings, services: ReviewServices) -> None:
    """Attach the review API routes to `app`."""
    _register_health_route(app)
    _register_list_albums_route(app, settings, services.manifest_loader)
    _register_get_album_route(app, settings, services.manifest_loader)
    _register_final_version_route(app, settings, services.set_final_version)
    _register_review_route(app, settings, services.review_store)
    _register_catalog_route(app, services.catalog)
    _register_audio_route(app, services.catalog)
    _register_subtraction_routes(app, services.subtractor)


def _register_health_route(app: FastAPI) -> None:
    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}


def _register_list_albums_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
) -> None:
    @app.get("/api/albums")
    def list_albums() -> list[AlbumSummarySchema]:
        albums: list[AlbumSummarySchema] = []
        in_root = settings.paths.albums_in
        if not in_root.is_dir():
            return albums
        for album_dir in sorted(
            (entry for entry in in_root.iterdir() if entry.is_dir()), key=lambda item: item.name
        ):
            manifest = album_dir / MANIFEST_NAME
            if not manifest.is_file():
                continue
            try:
                album = manifest_loader.load(manifest)
            except ValueError:
                continue
            albums.append(_album_summary(album_dir.name, album))
        return albums


def _register_get_album_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
) -> None:
    @app.get("/api/albums/{album_slug}", responses=ALBUM_ERROR_RESPONSES)
    def get_album(album_slug: str) -> AlbumSchema:
        _validate_album_slug(album_slug)
        manifest = settings.paths.albums_in / album_slug / MANIFEST_NAME
        if not manifest.is_file():
            raise HTTPException(status_code=404, detail=ALBUM_MANIFEST_NOT_FOUND)
        try:
            album = manifest_loader.load(manifest)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _album_schema(album_slug, album)


def _register_review_route(
    app: FastAPI,
    settings: Settings,
    review_store: ReviewStorePort,
) -> None:
    @app.get("/api/albums/{album_slug}/review", responses=ALBUM_ERROR_RESPONSES)
    def get_review(album_slug: str) -> ReviewStateSchema:
        _require_album_manifest(settings, album_slug)
        try:
            state = review_store.load(album_slug)
        except (TypeError, ValueError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _review_schema(state)

    @app.put("/api/albums/{album_slug}/review", responses=ALBUM_ERROR_RESPONSES)
    def put_review(album_slug: str, payload: ReviewStateSchema) -> ReviewStateSchema:
        _require_album_manifest(settings, album_slug)
        state = _review_state(payload)
        review_store.save(album_slug, state)
        return _review_schema(state)


def _register_final_version_route(
    app: FastAPI,
    settings: Settings,
    use_case: SetFinalVersion,
) -> None:
    @app.put(
        "/api/albums/{album_slug}/tracks/{track_number}/final", responses=ALBUM_ERROR_RESPONSES
    )
    def put_final_version(
        album_slug: str, track_number: int, payload: FinalVersionSchema
    ) -> AlbumSchema:
        _validate_album_slug(album_slug)
        manifest = settings.paths.albums_in / album_slug / MANIFEST_NAME
        if not manifest.is_file():
            raise HTTPException(status_code=404, detail=ALBUM_MANIFEST_NOT_FOUND)
        try:
            album = use_case.execute(manifest, track_number, payload.variant, payload.file_id)
        except FileNotFoundError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _album_schema(album_slug, album)


def _register_catalog_route(app: FastAPI, catalog: ReviewCatalogPort) -> None:
    @app.get("/api/projects/{project}/catalog", responses=CATALOG_ERROR_RESPONSES)
    def get_catalog(project: str) -> CatalogSchema:
        try:
            found = catalog.catalog(project)
        except FileNotFoundError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        return _catalog_schema(found)


def _register_audio_route(app: FastAPI, catalog: ReviewCatalogPort) -> None:
    @app.get("/api/files/{file_id}/audio", responses=CATALOG_ERROR_RESPONSES)
    def get_audio(file_id: str) -> FileResponse:
        try:
            path = catalog.resolve_file(file_id)
        except FileNotFoundError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        media_type = MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream")
        return FileResponse(path, media_type=media_type, filename=path.name)


def _register_subtraction_routes(app: FastAPI, subtractor: AudioSubtractor) -> None:
    @app.post("/api/subtractions", responses=SUBTRACTION_ERROR_RESPONSES)
    def create_subtraction(payload: SubtractionRequestSchema) -> SubtractionResultSchema:
        try:
            expression = SubtractionExpression(
                add=tuple(payload.add), subtract=tuple(payload.subtract)
            )
            result = subtractor.compute(expression)
        except SubtractionTermError as error:
            raise HTTPException(
                status_code=404 if error.missing else 422,
                detail={"message": str(error), "term_id": error.term_id},
            ) from error
        except FileNotFoundError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except (OSError, ValueError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _subtraction_schema(result)

    @app.get("/api/subtractions/{result_id}/audio", responses=SUBTRACTION_ERROR_RESPONSES)
    def get_subtraction_audio(result_id: str) -> FileResponse:
        try:
            path = subtractor.audio_path(result_id)
        except FileNotFoundError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        return FileResponse(path, media_type="audio/wav", filename=f"subtraction-{result_id}.wav")


def _subtraction_schema(result: SubtractionAudio) -> SubtractionResultSchema:
    return SubtractionResultSchema(
        id=result.id,
        duration_seconds=result.duration_seconds,
        sample_rate=result.sample_rate,
        channels=result.channels,
        audio_url=f"/api/subtractions/{result.id}/audio",
    )


def _require_album_manifest(settings: Settings, album_slug: str) -> None:
    _validate_album_slug(album_slug)
    manifest = settings.paths.albums_in / album_slug / MANIFEST_NAME
    if not manifest.is_file():
        raise HTTPException(status_code=404, detail=ALBUM_MANIFEST_NOT_FOUND)


def _validate_album_slug(album_slug: str) -> None:
    if (
        not album_slug
        or album_slug in {".", ".."}
        or album_slug != album_slug.strip()
        or any(separator in album_slug for separator in ("/", "\\"))
    ):
        raise HTTPException(status_code=400, detail="invalid album slug")


def _review_schema(state: ReviewState) -> ReviewStateSchema:
    tracks: dict[str, ReviewTrackStateSchema] = {}
    for project, variants in state.tracks.items():
        tracks[project] = ReviewTrackStateSchema(
            variants={
                variant: _variant_schema(variant_state)
                for variant, variant_state in variants.items()
            }
        )
    return ReviewStateSchema(version=state.version, tracks=tracks)


def _variant_schema(variant_state: ReviewVariantState) -> ReviewVariantStateSchema:
    return ReviewVariantStateSchema(
        comments=[
            ReviewCommentSchema(
                id=comment.id,
                time_seconds=comment.time_seconds,
                text=comment.text,
                track=comment.track,
            )
            for comment in variant_state.comments
        ],
        workspaces=[
            ReviewWorkspaceSchema(
                id=workspace.id,
                name=workspace.name,
                rows=[
                    ReviewWorkspaceRowSchema(
                        balance=row.balance,
                        file_id=row.file_id,
                        gain=row.gain,
                        mute=row.mute,
                        solo=row.solo,
                    )
                    for row in workspace.rows
                ],
            )
            for workspace in variant_state.workspaces
        ],
    )


def _review_state(schema: ReviewStateSchema) -> ReviewState:
    tracks: dict[str, dict[str, ReviewVariantState]] = {}
    for project, track in schema.tracks.items():
        _validate_review_key(project, "project")
        variants: dict[str, ReviewVariantState] = {}
        for variant, variant_state in track.variants.items():
            _validate_review_key(variant, "variant")
            variants[variant] = _variant_state(variant_state)
        tracks[project] = variants
    return ReviewState(version=schema.version, tracks=tracks)


def _variant_state(schema: ReviewVariantStateSchema) -> ReviewVariantState:
    seen_ids: set[str] = set()
    comments: list[ReviewComment] = []
    for comment in schema.comments:
        if comment.id in seen_ids:
            raise HTTPException(status_code=422, detail="duplicate comment id")
        seen_ids.add(comment.id)
        comments.append(
            ReviewComment(
                id=comment.id,
                time_seconds=comment.time_seconds,
                text=comment.text,
                track=comment.track,
            )
        )
    seen_workspaces: set[str] = set()
    workspaces: list[ReviewWorkspace] = []
    for workspace in schema.workspaces:
        if workspace.id in seen_workspaces:
            raise HTTPException(status_code=422, detail="duplicate workspace id")
        seen_workspaces.add(workspace.id)
        seen_files: set[str] = set()
        rows: list[ReviewWorkspaceRow] = []
        for row in workspace.rows:
            if row.file_id in seen_files:
                raise HTTPException(status_code=422, detail="duplicate workspace row")
            seen_files.add(row.file_id)
            rows.append(
                ReviewWorkspaceRow(
                    balance=row.balance,
                    file_id=row.file_id,
                    gain=row.gain,
                    mute=row.mute,
                    solo=row.solo,
                )
            )
        workspaces.append(ReviewWorkspace(id=workspace.id, name=workspace.name, rows=tuple(rows)))
    return ReviewVariantState(comments=tuple(comments), workspaces=tuple(workspaces))


def _validate_review_key(value: str, label: str) -> None:
    if not value or not value.strip():
        raise HTTPException(status_code=422, detail=f"invalid {label} name")


def _album_summary(slug: str, album: Album) -> AlbumSummarySchema:
    summary = AlbumSummary(
        slug=slug,
        artist=album.artist,
        title=album.title,
        year=album.year,
        track_count=len(album.tracks),
    )
    return AlbumSummarySchema(
        slug=summary.slug,
        artist=summary.artist,
        album=summary.title,
        year=summary.year,
        track_count=summary.track_count,
    )


def _album_schema(slug: str, album: Album) -> AlbumSchema:
    tracks = [
        TrackSchema(
            number=track.number,
            title=track.title,
            project=album.project_name(track),
            versions=[
                VersionSchema(label=version.label.value, audio=version.audio.as_posix())
                for version in track.versions
            ],
        )
        for track in album.tracks
    ]
    return AlbumSchema(
        slug=slug,
        artist=album.artist,
        album=album.title,
        year=album.year,
        cover=album.cover.as_posix(),
        tracks=tracks,
    )


def _catalog_schema(found: ReviewCatalog) -> CatalogSchema:
    return CatalogSchema(
        project=found.project,
        inputs=[_file_schema(item) for item in found.inputs],
        outputs=[_file_schema(item) for item in found.outputs],
    )


def _file_schema(file: ReviewFile) -> ReviewFileSchema:
    artifact = None
    if file.artifact is not None:
        artifact = ReviewArtifactSchema(
            stage=file.artifact.stage,
            op=file.artifact.op,
            source=file.artifact.source,
            channels=list(file.artifact.channels),
            channel_count=file.artifact.channel_count,
            model=file.artifact.model,
            recipe=file.artifact.recipe,
        )
    return ReviewFileSchema(
        id=file.id,
        name=file.name,
        relative_path=file.relative_path,
        area=file.area.value,
        size_bytes=file.size_bytes,
        channels=file.channels,
        artifact=artifact,
    )
