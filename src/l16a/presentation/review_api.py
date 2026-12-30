"""FastAPI application for the local review screen."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Final, Self

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from l16a.application.ports.audio_subtractor import AudioSubtractor, SubtractionAudio
from l16a.application.ports.manifest_loader import ManifestLoader
from l16a.application.ports.manifest_writer import ManifestWriter
from l16a.application.ports.profiles import ProfilesPort
from l16a.application.ports.review_catalog import ReviewCatalogPort
from l16a.application.ports.review_store import ReviewStorePort
from l16a.application.use_cases.set_final_version import SetFinalVersion
from l16a.domain.profile import ProfileEntry, ProfileRevision
from l16a.domain.review import (
    REVIEW_STATE_VERSION,
    ReviewCatalog,
    ReviewComment,
    ReviewFile,
    ReviewLayout,
    ReviewLayoutRow,
    ReviewState,
    ReviewVariantState,
    WorkspaceSummary,
)
from l16a.domain.subtraction import SubtractionExpression, SubtractionTermError
from l16a.domain.workspace import Track, TrackSource, TrackSources, Workspace
from l16a.infra.settings import Settings

MANIFEST_NAME: Final = "workspace.yaml"
_WORKSPACE_SLUG_CLEAN = re.compile(r"[^a-z0-9]+")
ROLE_PROVIDERS: Final[dict[str, frozenset[str]]] = {
    "studio": frozenset({"tidal", "qobuz", "deezer", "amazon"}),
    "atmos": frozenset({"tidal", "amazon"}),
    "360ra": frozenset({"amazon"}),
}
WORKSPACE_MANIFEST_NOT_FOUND: Final = "workspace manifest not found"
AUDIO_MP4: Final = "audio/mp4"
MEDIA_TYPES: Final[dict[str, str]] = {
    ".wav": "audio/wav",
    ".flac": "audio/flac",
    ".mp3": "audio/mpeg",
    ".m4a": AUDIO_MP4,
    ".mp4": AUDIO_MP4,
    ".mhas": AUDIO_MP4,
}
WORKSPACE_ERROR_RESPONSES: Final[dict[int | str, dict[str, object]]] = {
    400: {"description": "Invalid workspace slug."},
    404: {"description": "Workspace manifest not found."},
    422: {"description": "Invalid workspace manifest or review state."},
}
CATALOG_ERROR_RESPONSES: Final[dict[int | str, dict[str, object]]] = {
    400: {"description": "Invalid audiost project or file id."},
    404: {"description": "Audiost project or file not found."},
}
SUBTRACTION_ERROR_RESPONSES: Final[dict[int | str, dict[str, object]]] = {
    404: {"description": "Subtraction result or audio source not found."},
    422: {"description": "Invalid subtraction expression or audio source."},
}
WORKSPACE_CREATE_ERROR_RESPONSES: Final[dict[int | str, dict[str, object]]] = {
    **WORKSPACE_ERROR_RESPONSES,
    409: {"description": "Workspace already exists."},
}
PROFILES_ERROR_RESPONSES: Final[dict[int | str, dict[str, object]]] = {
    400: {"description": "Invalid audiost project or track."},
    404: {"description": "Workspace, track or audiost project not found."},
    422: {"description": "Invalid 360RA profiles."},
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
    """All input and output audio files of one audiost project."""

    audiost_project: str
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
    """One release version declared in the workspace manifest."""

    label: str
    audio: str


class TrackSourceSchema(BaseModel):
    """Provider and id configured for one source role."""

    model_config = ConfigDict(extra="forbid")

    provider: str = Field(min_length=1)
    id: str = Field(min_length=1)


class TrackSourcesUpdateSchema(BaseModel):
    """Provider ids to store for the source roles of one track."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    studio: TrackSourceSchema | None = None
    atmos: TrackSourceSchema | None = None
    sony_360ra: TrackSourceSchema | None = Field(default=None, alias="360ra")


class TrackSchema(BaseModel):
    """One track returned by the workspace endpoint."""

    number: int
    title: str
    artist: str
    album: str
    year: int
    cover: str
    audiost_project: str
    sources: dict[str, TrackSourceSchema]
    versions: list[VersionSchema]


class WorkspaceCreateSchema(BaseModel):
    """Payload to create an empty workspace."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)

    @field_validator("name")
    @classmethod
    def _name_has_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            msg = "workspace name cannot be blank"
            raise ValueError(msg)
        return cleaned


class ProfileInputSchema(BaseModel):
    """One source profile sent by the profile editor."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)
    primary: list[str]


class ProfileSchema(BaseModel):
    """One source profile returned to the profile editor."""

    id: int
    name: str
    primary: list[str]
    rest: list[str]


class ProfilesSchema(BaseModel):
    """Active profiles of one audiost project and source."""

    profiles: list[ProfileSchema]


class ProfileLayoutSchema(BaseModel):
    """Units available for a profile source."""

    source: str
    units: list[str]


class ProfileRevisionSchema(BaseModel):
    """One immutable profile revision."""

    revision: int
    action: str
    name: str
    primary: list[str]
    rest: list[str]
    created_at: str


class ProfileHistorySchema(BaseModel):
    """Stored profile with its complete revision list."""

    id: int
    name: str
    deleted_at: str | None
    revisions: list[ProfileRevisionSchema]


class ProfilesHistorySchema(BaseModel):
    """Every stored profile, active or soft-deleted, with revisions."""

    profiles: list[ProfileHistorySchema]


class WorkspaceSchema(BaseModel):
    """Workspace metadata and its tracks for the review UI."""

    slug: str
    name: str
    tracks: list[TrackSchema]


class WorkspaceSummarySchema(BaseModel):
    """Compact workspace entry for the workspace picker."""

    slug: str
    name: str
    track_count: int


class ReviewCommentSchema(BaseModel):
    """One review comment in the workspace review file."""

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


class ReviewLayoutRowSchema(BaseModel):
    """One track row stored inside a saved layout."""

    model_config = ConfigDict(extra="forbid")

    file_id: str = Field(min_length=1)
    mute: bool = False
    solo: bool = False
    gain: float = Field(default=0.0, ge=-36.0, le=36.0, allow_inf_nan=False)
    balance: float = Field(default=0.0, ge=-100.0, le=100.0, allow_inf_nan=False)

    @model_validator(mode="after")
    def _solo_and_mute_are_exclusive(self) -> Self:
        if self.mute and self.solo:
            msg = "a layout row cannot be both mute and solo"
            raise ValueError(msg)
        return self


class ReviewLayoutSchema(BaseModel):
    """A named layout saved for one variant."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    rows: list[ReviewLayoutRowSchema] = Field(default_factory=list[ReviewLayoutRowSchema])

    @field_validator("name")
    @classmethod
    def _name_has_content(cls, value: str) -> str:
        if not value.strip():
            msg = "layout name cannot be blank"
            raise ValueError(msg)
        return value


class ReviewVariantStateSchema(BaseModel):
    """Review state stored for one variant of a track."""

    model_config = ConfigDict(extra="forbid")

    comments: list[ReviewCommentSchema] = Field(default_factory=list[ReviewCommentSchema])
    layouts: list[ReviewLayoutSchema] = Field(default_factory=list[ReviewLayoutSchema])


class ReviewTrackStateSchema(BaseModel):
    """Review state stored for one audiost project."""

    model_config = ConfigDict(extra="forbid")

    variants: dict[str, ReviewVariantStateSchema] = Field(default_factory=dict)


class FinalVersionSchema(BaseModel):
    """Payload that sets or clears the final version of a track variant."""

    model_config = ConfigDict(extra="forbid")

    variant: str = Field(min_length=1)
    file_id: str | None = None


class ReviewStateSchema(BaseModel):
    """Review state stored for one workspace."""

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
    manifest_writer: ManifestWriter
    review_store: ReviewStorePort
    set_final_version: SetFinalVersion
    subtractor: AudioSubtractor
    profiles: ProfilesPort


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
    _register_list_workspaces_route(app, settings, services.manifest_loader)
    _register_get_workspace_route(app, settings, services.manifest_loader)
    _register_create_workspace_route(app, settings, services.manifest_writer)
    _register_track_sources_route(app, settings, services.manifest_loader, services.manifest_writer)
    _register_profiles_routes(app, settings, services.manifest_loader, services.profiles)
    _register_final_version_route(app, settings, services.set_final_version)
    _register_review_route(app, settings, services.review_store)
    _register_catalog_route(app, services.catalog)
    _register_audio_route(app, services.catalog)
    _register_subtraction_routes(app, services.subtractor)


def _register_health_route(app: FastAPI) -> None:
    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}


def _register_list_workspaces_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
) -> None:
    @app.get("/api/workspaces")
    def list_workspaces() -> list[WorkspaceSummarySchema]:
        workspaces: list[WorkspaceSummarySchema] = []
        in_root = settings.paths.workspaces_in
        if not in_root.is_dir():
            return workspaces
        for workspace_dir in sorted(
            (entry for entry in in_root.iterdir() if entry.is_dir()), key=lambda item: item.name
        ):
            manifest = workspace_dir / MANIFEST_NAME
            if not manifest.is_file():
                continue
            try:
                workspace = manifest_loader.load(manifest)
            except ValueError:
                continue
            workspaces.append(_workspace_summary(workspace_dir.name, workspace))
        return workspaces


def _register_get_workspace_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
) -> None:
    @app.get("/api/workspaces/{workspace_slug}", responses=WORKSPACE_ERROR_RESPONSES)
    def get_workspace(workspace_slug: str) -> WorkspaceSchema:
        _validate_workspace_slug(workspace_slug)
        manifest = settings.paths.workspaces_in / workspace_slug / MANIFEST_NAME
        if not manifest.is_file():
            raise HTTPException(status_code=404, detail=WORKSPACE_MANIFEST_NOT_FOUND)
        try:
            workspace = manifest_loader.load(manifest)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _workspace_schema(workspace_slug, workspace)


def _register_create_workspace_route(
    app: FastAPI,
    settings: Settings,
    manifest_writer: ManifestWriter,
) -> None:
    @app.post("/api/workspaces", status_code=201, responses=WORKSPACE_CREATE_ERROR_RESPONSES)
    def create_workspace(payload: WorkspaceCreateSchema) -> WorkspaceSchema:
        slug = _workspace_slug_from_name(payload.name)
        if not slug:
            raise HTTPException(status_code=400, detail="invalid workspace name")
        in_root = settings.paths.workspaces_in
        workspace_dir = in_root / slug
        manifest = workspace_dir / MANIFEST_NAME
        if manifest.exists():
            raise HTTPException(status_code=409, detail="workspace already exists")
        workspace_dir.mkdir(parents=True, exist_ok=True)
        workspace = Workspace(name=payload.name, tracks=())
        manifest_writer.save(manifest, workspace)
        return _workspace_schema(slug, workspace)


def _register_track_sources_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
    manifest_writer: ManifestWriter,
) -> None:
    @app.put(
        "/api/workspaces/{workspace_slug}/tracks/{track_number}/sources",
        responses=WORKSPACE_ERROR_RESPONSES,
    )
    def put_track_sources(
        workspace_slug: str,
        track_number: int,
        payload: TrackSourcesUpdateSchema,
    ) -> WorkspaceSchema:
        manifest = _workspace_manifest(settings, workspace_slug)
        workspace = _load_workspace(manifest_loader, manifest)
        track = _find_track(workspace, track_number)
        sources = TrackSources(
            studio=_source_from_update("studio", payload.studio),
            atmos=_source_from_update("atmos", payload.atmos),
            sony_360ra=_source_from_update("360ra", payload.sony_360ra),
        )
        updated_track = replace(track, sources=sources)
        updated = replace(
            workspace,
            tracks=tuple(
                updated_track if item.number == track_number else item for item in workspace.tracks
            ),
        )
        manifest_writer.save(manifest, updated)
        return _workspace_schema(workspace_slug, updated)


def _register_profiles_routes(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
    profiles: ProfilesPort,
) -> None:
    _register_profile_layout_route(app, settings, manifest_loader, profiles)
    _register_profile_list_route(app, settings, manifest_loader, profiles)
    _register_profile_create_route(app, settings, manifest_loader, profiles)
    _register_profile_update_route(app, settings, manifest_loader, profiles)
    _register_profile_delete_route(app, settings, manifest_loader, profiles)
    _register_profile_restore_route(app, settings, manifest_loader, profiles)
    _register_profile_history_route(app, settings, manifest_loader, profiles)


def _register_profile_layout_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
    profiles: ProfilesPort,
) -> None:
    @app.get(
        "/api/workspaces/{workspace_slug}/tracks/{track_number}/sources/{source}/profile-layout",
        responses=PROFILES_ERROR_RESPONSES,
    )
    def get_profile_layout(
        workspace_slug: str, track_number: int, source: str
    ) -> ProfileLayoutSchema:
        _track_audiost_project(settings, manifest_loader, workspace_slug, track_number)
        try:
            layout = profiles.layout(source)
        except (LookupError, ValueError) as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        return ProfileLayoutSchema(source=layout.source, units=list(layout.units))


def _register_profile_list_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
    profiles: ProfilesPort,
) -> None:
    @app.get(
        "/api/workspaces/{workspace_slug}/tracks/{track_number}/sources/{source}/profiles",
        responses=PROFILES_ERROR_RESPONSES,
    )
    def get_profiles(
        workspace_slug: str,
        track_number: int,
        source: str,
    ) -> ProfilesSchema:
        project = _track_audiost_project(settings, manifest_loader, workspace_slug, track_number)
        try:
            return _profiles_schema(profiles.list_active(project, source))
        except LookupError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except (TypeError, ValueError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error


def _register_profile_create_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
    profiles: ProfilesPort,
) -> None:
    @app.post(
        "/api/workspaces/{workspace_slug}/tracks/{track_number}/sources/{source}/profiles",
        responses=PROFILES_ERROR_RESPONSES,
    )
    def post_profile(
        workspace_slug: str,
        track_number: int,
        source: str,
        payload: ProfileInputSchema,
    ) -> ProfileSchema:
        project = _track_audiost_project(settings, manifest_loader, workspace_slug, track_number)
        try:
            entry = profiles.create(project, source, payload.name, payload.primary)
        except (FileNotFoundError, LookupError) as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except (TypeError, ValueError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _profile_schema(entry)


def _register_profile_update_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
    profiles: ProfilesPort,
) -> None:
    @app.put(
        "/api/workspaces/{workspace_slug}/tracks/{track_number}/sources/{source}/profiles/{profile_id}",
        responses=PROFILES_ERROR_RESPONSES,
    )
    def put_profile(
        workspace_slug: str,
        track_number: int,
        source: str,
        profile_id: int,
        payload: ProfileInputSchema,
    ) -> ProfileSchema:
        project = _track_audiost_project(settings, manifest_loader, workspace_slug, track_number)
        try:
            entry = profiles.update(
                project,
                source,
                profile_id,
                payload.name,
                payload.primary,
            )
        except (FileNotFoundError, LookupError) as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except (TypeError, ValueError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _profile_schema(entry)


def _register_profile_delete_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
    profiles: ProfilesPort,
) -> None:
    @app.delete(
        "/api/workspaces/{workspace_slug}/tracks/{track_number}/sources/{source}/profiles/{profile_id}",
        responses=PROFILES_ERROR_RESPONSES,
    )
    def delete_profile(
        workspace_slug: str,
        track_number: int,
        source: str,
        profile_id: int,
    ) -> ProfileSchema:
        project = _track_audiost_project(settings, manifest_loader, workspace_slug, track_number)
        try:
            entry = profiles.delete(project, source, profile_id)
        except (FileNotFoundError, LookupError) as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except (TypeError, ValueError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _profile_schema(entry)


def _register_profile_restore_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
    profiles: ProfilesPort,
) -> None:
    @app.post(
        "/api/workspaces/{workspace_slug}/tracks/{track_number}/sources/{source}/profiles/{profile_id}/restore",
        responses=PROFILES_ERROR_RESPONSES,
    )
    def restore_profile(
        workspace_slug: str,
        track_number: int,
        source: str,
        profile_id: int,
    ) -> ProfileSchema:
        project = _track_audiost_project(settings, manifest_loader, workspace_slug, track_number)
        try:
            entry = profiles.restore(project, source, profile_id)
        except (FileNotFoundError, LookupError) as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except (TypeError, ValueError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _profile_schema(entry)


def _register_profile_history_route(
    app: FastAPI,
    settings: Settings,
    manifest_loader: ManifestLoader,
    profiles: ProfilesPort,
) -> None:
    @app.get(
        "/api/workspaces/{workspace_slug}/tracks/{track_number}/sources/{source}/profiles/history",
        responses=PROFILES_ERROR_RESPONSES,
    )
    def get_profile_history(
        workspace_slug: str,
        track_number: int,
        source: str,
    ) -> ProfilesHistorySchema:
        project = _track_audiost_project(settings, manifest_loader, workspace_slug, track_number)
        try:
            entries = sorted(
                (
                    *profiles.list_active(project, source),
                    *profiles.list_archived(project, source),
                ),
                key=lambda item: item.id,
            )
            return ProfilesHistorySchema(
                profiles=[
                    _profile_history_schema(
                        entry,
                        profiles.history(project, source, entry.id),
                    )
                    for entry in entries
                ]
            )
        except LookupError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except (TypeError, ValueError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error


def _track_audiost_project(
    settings: Settings,
    manifest_loader: ManifestLoader,
    workspace_slug: str,
    track_number: int,
) -> str:
    manifest = _workspace_manifest(settings, workspace_slug)
    workspace = _load_workspace(manifest_loader, manifest)
    track = _find_track(workspace, track_number)
    return workspace.audiost_project_name(track)


def _register_review_route(
    app: FastAPI,
    settings: Settings,
    review_store: ReviewStorePort,
) -> None:
    @app.get("/api/workspaces/{workspace_slug}/review", responses=WORKSPACE_ERROR_RESPONSES)
    def get_review(workspace_slug: str) -> ReviewStateSchema:
        _require_workspace_manifest(settings, workspace_slug)
        try:
            state = review_store.load(workspace_slug)
        except (TypeError, ValueError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _review_schema(state)

    @app.put("/api/workspaces/{workspace_slug}/review", responses=WORKSPACE_ERROR_RESPONSES)
    def put_review(workspace_slug: str, payload: ReviewStateSchema) -> ReviewStateSchema:
        _require_workspace_manifest(settings, workspace_slug)
        state = _review_state(payload)
        review_store.save(workspace_slug, state)
        return _review_schema(state)


def _register_final_version_route(
    app: FastAPI,
    settings: Settings,
    use_case: SetFinalVersion,
) -> None:
    @app.put(
        "/api/workspaces/{workspace_slug}/tracks/{track_number}/final",
        responses=WORKSPACE_ERROR_RESPONSES,
    )
    def put_final_version(
        workspace_slug: str, track_number: int, payload: FinalVersionSchema
    ) -> WorkspaceSchema:
        _validate_workspace_slug(workspace_slug)
        manifest = settings.paths.workspaces_in / workspace_slug / MANIFEST_NAME
        if not manifest.is_file():
            raise HTTPException(status_code=404, detail=WORKSPACE_MANIFEST_NOT_FOUND)
        try:
            workspace = use_case.execute(manifest, track_number, payload.variant, payload.file_id)
        except FileNotFoundError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return _workspace_schema(workspace_slug, workspace)


def _register_catalog_route(app: FastAPI, catalog: ReviewCatalogPort) -> None:
    @app.get(
        "/api/audiost-projects/{audiost_project}/catalog",
        responses=CATALOG_ERROR_RESPONSES,
    )
    def get_catalog(audiost_project: str) -> CatalogSchema:
        try:
            found = catalog.catalog(audiost_project)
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
        return FileResponse(path, media_type=media_type)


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
        return FileResponse(path, media_type="audio/wav")


def _subtraction_schema(result: SubtractionAudio) -> SubtractionResultSchema:
    return SubtractionResultSchema(
        id=result.id,
        duration_seconds=result.duration_seconds,
        sample_rate=result.sample_rate,
        channels=result.channels,
        audio_url=f"/api/subtractions/{result.id}/audio",
    )


def _require_workspace_manifest(settings: Settings, workspace_slug: str) -> None:
    _workspace_manifest(settings, workspace_slug)


def _workspace_manifest(settings: Settings, workspace_slug: str) -> Path:
    _validate_workspace_slug(workspace_slug)
    manifest = settings.paths.workspaces_in / workspace_slug / MANIFEST_NAME
    if not manifest.is_file():
        raise HTTPException(status_code=404, detail=WORKSPACE_MANIFEST_NOT_FOUND)
    return manifest


def _load_workspace(manifest_loader: ManifestLoader, manifest: Path) -> Workspace:
    try:
        return manifest_loader.load(manifest)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


def _find_track(workspace: Workspace, track_number: int) -> Track:
    track = next((item for item in workspace.tracks if item.number == track_number), None)
    if track is None:
        raise HTTPException(status_code=404, detail=f"track not found: {track_number}")
    return track


def _source_from_update(role: str, payload: TrackSourceSchema | None) -> TrackSource | None:
    if payload is None:
        return None
    provider = payload.provider.strip().lower()
    track_id = payload.id.strip()
    if not provider or not track_id:
        raise HTTPException(status_code=422, detail=f"invalid {role} source")
    if provider not in ROLE_PROVIDERS[role]:
        msg = f"provider {provider!r} does not provide {role}"
        raise HTTPException(status_code=422, detail=msg)
    return TrackSource(provider=provider, id=track_id)


def _workspace_slug_from_name(name: str) -> str:
    normalized = unicodedata.normalize("NFKD", name)
    ascii_value = normalized.encode("ascii", "ignore").decode("ascii").lower()
    return _WORKSPACE_SLUG_CLEAN.sub("-", ascii_value).strip("-")


def _profile_schema(entry: ProfileEntry) -> ProfileSchema:
    return ProfileSchema(
        id=entry.id,
        name=entry.name,
        primary=list(entry.primary),
        rest=list(entry.rest),
    )


def _profiles_schema(
    entries: tuple[ProfileEntry, ...],
) -> ProfilesSchema:
    return ProfilesSchema(profiles=[_profile_schema(entry) for entry in entries])


def _profile_history_schema(
    entry: ProfileEntry,
    revisions: tuple[ProfileRevision, ...],
) -> ProfileHistorySchema:
    return ProfileHistorySchema(
        id=entry.id,
        name=entry.name,
        deleted_at=entry.deleted_at.isoformat() if entry.deleted_at is not None else None,
        revisions=[
            ProfileRevisionSchema(
                revision=item.revision,
                action=item.action.value,
                name=item.profile.name,
                primary=list(item.profile.primary),
                rest=list(item.profile.rest),
                created_at=item.created_at.isoformat(),
            )
            for item in revisions
        ],
    )


def _validate_workspace_slug(workspace_slug: str) -> None:
    if (
        not workspace_slug
        or workspace_slug in {".", ".."}
        or workspace_slug != workspace_slug.strip()
        or any(separator in workspace_slug for separator in ("/", "\\"))
    ):
        raise HTTPException(status_code=400, detail="invalid workspace slug")


def _review_schema(state: ReviewState) -> ReviewStateSchema:
    tracks: dict[str, ReviewTrackStateSchema] = {}
    for audiost_project, variants in state.tracks.items():
        tracks[audiost_project] = ReviewTrackStateSchema(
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
        layouts=[
            ReviewLayoutSchema(
                id=layout.id,
                name=layout.name,
                rows=[
                    ReviewLayoutRowSchema(
                        balance=row.balance,
                        file_id=row.file_id,
                        gain=row.gain,
                        mute=row.mute,
                        solo=row.solo,
                    )
                    for row in layout.rows
                ],
            )
            for layout in variant_state.layouts
        ],
    )


def _review_state(schema: ReviewStateSchema) -> ReviewState:
    tracks: dict[str, dict[str, ReviewVariantState]] = {}
    for audiost_project, track in schema.tracks.items():
        _validate_review_key(audiost_project, "audiost_project")
        variants: dict[str, ReviewVariantState] = {}
        for variant, variant_state in track.variants.items():
            _validate_review_key(variant, "variant")
            variants[variant] = _variant_state(variant_state)
        tracks[audiost_project] = variants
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
    seen_layouts: set[str] = set()
    layouts: list[ReviewLayout] = []
    for layout in schema.layouts:
        if layout.id in seen_layouts:
            raise HTTPException(status_code=422, detail="duplicate layout id")
        seen_layouts.add(layout.id)
        seen_files: set[str] = set()
        rows: list[ReviewLayoutRow] = []
        for row in layout.rows:
            if row.file_id in seen_files:
                raise HTTPException(status_code=422, detail="duplicate layout row")
            seen_files.add(row.file_id)
            rows.append(
                ReviewLayoutRow(
                    balance=row.balance,
                    file_id=row.file_id,
                    gain=row.gain,
                    mute=row.mute,
                    solo=row.solo,
                )
            )
        layouts.append(ReviewLayout(id=layout.id, name=layout.name, rows=tuple(rows)))
    return ReviewVariantState(comments=tuple(comments), layouts=tuple(layouts))


def _validate_review_key(value: str, label: str) -> None:
    if not value or not value.strip():
        raise HTTPException(status_code=422, detail=f"invalid {label} name")


def _workspace_summary(slug: str, workspace: Workspace) -> WorkspaceSummarySchema:
    summary = WorkspaceSummary(
        slug=slug,
        name=workspace.name,
        track_count=len(workspace.tracks),
    )
    return WorkspaceSummarySchema(
        slug=summary.slug,
        name=summary.name,
        track_count=summary.track_count,
    )


def _workspace_schema(slug: str, workspace: Workspace) -> WorkspaceSchema:
    tracks = [
        TrackSchema(
            number=track.number,
            title=track.title,
            artist=track.artist,
            album=track.album,
            year=track.year,
            cover=track.cover.as_posix(),
            audiost_project=workspace.audiost_project_name(track),
            sources={
                role.value: TrackSourceSchema(provider=source.provider, id=source.id)
                for role, source in track.sources.items()
            },
            versions=[
                VersionSchema(label=version.label.value, audio=version.audio.as_posix())
                for version in track.versions
            ],
        )
        for track in workspace.tracks
    ]
    return WorkspaceSchema(slug=slug, name=workspace.name, tracks=tracks)


def _catalog_schema(found: ReviewCatalog) -> CatalogSchema:
    return CatalogSchema(
        audiost_project=found.audiost_project,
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
