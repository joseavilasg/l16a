"""Composition root for the command-line interface."""

from pathlib import Path

from fastapi import FastAPI

from l16a.application.ports.media_probe import MediaProbe
from l16a.application.ports.review_catalog import ReviewCatalogPort
from l16a.application.ports.track_matcher import TrackMatcher
from l16a.application.profiles import ProfilesService
from l16a.application.source_search import SourceSearchService
from l16a.application.use_cases.acquire_workspace import AcquireWorkspace
from l16a.application.use_cases.build_workspace import BuildWorkspace
from l16a.application.use_cases.match_workspace import MatchWorkspace
from l16a.application.use_cases.prepare_sources import PrepareSources
from l16a.application.use_cases.pull_workspace import PullWorkspace
from l16a.application.use_cases.push_workspace import PushWorkspace
from l16a.application.use_cases.render_thumbnail import RenderThumbnail
from l16a.application.use_cases.render_video import RenderVideo
from l16a.application.use_cases.separate_workspace import SeparateWorkspace
from l16a.application.use_cases.set_final_version import SetFinalVersion
from l16a.domain.sony360ra import Sony360RAProfileLayout
from l16a.infra.audiost import LocalAudiostPreparer
from l16a.infra.audiost_review import AudiostReviewCatalog
from l16a.infra.colab import ColabSeparator
from l16a.infra.database import create_session_factory
from l16a.infra.ffmpeg.loudness import FfmpegLoudnessAnalyzer
from l16a.infra.ffmpeg.probe import FfprobeMediaProbe
from l16a.infra.ffmpeg.subtraction import FfmpegAudioSubtractor
from l16a.infra.ffmpeg.video import FfmpegVideoRenderer
from l16a.infra.gomusic import GomusicConfig, GomusicDownloader, GomusicMatcher
from l16a.infra.gomusic_catalog import GomusicSourceCatalog
from l16a.infra.media_catalog import SqlAlchemyMediaCatalog
from l16a.infra.process import SubprocessRunner
from l16a.infra.profiles import SqlAlchemyProfilesRepository
from l16a.infra.rclone import RcloneStorage
from l16a.infra.review_json_importer import ReviewJsonImporter
from l16a.infra.review_store import SqlAlchemyReviewStore
from l16a.infra.settings import Settings
from l16a.infra.sony360ra_profiles import (
    Sony360RAProfileImporter,
    Sony360RAProfileMaterializer,
)
from l16a.infra.source_roles import SqlAlchemySourceRoleOrder
from l16a.infra.thumbnails.pillow_renderer import PillowThumbnailRenderer
from l16a.infra.workspace_repository import (
    SqlAlchemyWorkspaceRepository,
    YamlWorkspaceImporter,
)
from l16a.infra.yaml_manifest import YamlManifestLoader
from l16a.presentation.review_api import ReviewServices, create_review_app

AUDIOST_INPUT_SETTING = "paths.audiost_input"


def build_thumbnail_use_case() -> RenderThumbnail:
    """Build the thumbnail use case with its Pillow renderer."""
    return RenderThumbnail(PillowThumbnailRenderer())


def build_render_use_case() -> RenderVideo:
    """Build the video use case with its ffmpeg adapters."""
    return RenderVideo(FfmpegLoudnessAnalyzer(), FfmpegVideoRenderer())


def build_media_probe() -> MediaProbe:
    """Build the probe used to size the progress line."""
    return FfprobeMediaProbe()


def build_settings() -> Settings:
    """Build the settings read from the environment and the local `.env` file."""
    return Settings()


def _gomusic_config(settings: Settings) -> GomusicConfig:
    return GomusicConfig(
        executable=settings.paths.gomusic,
        config=settings.paths.gomusic_config,
        working_dir=settings.paths.gomusic_dir,
    )


def build_matcher(settings: Settings) -> TrackMatcher:
    """Build the catalog matcher configured for the local gomusic executable."""
    return GomusicMatcher(_gomusic_config(settings))


def build_source_search(settings: Settings) -> SourceSearchService:
    """Build the cached source search service for the local gomusic executable."""
    return SourceSearchService(
        GomusicSourceCatalog(_gomusic_config(settings)),
        SqlAlchemySourceRoleOrder(create_session_factory(settings.storage.database)),
    )


def build_workspace_repository(settings: Settings) -> SqlAlchemyWorkspaceRepository:
    """Build the workspace repository and import legacy YAML manifests once."""
    repository = SqlAlchemyWorkspaceRepository(
        create_session_factory(settings.storage.database),
        settings.paths.workspaces_in,
    )
    YamlWorkspaceImporter(
        repository,
        YamlManifestLoader(),
        settings.paths.workspaces_in,
    ).import_legacy()
    return repository


def build_match_use_case(settings: Settings) -> MatchWorkspace:
    """Build the match use case with gomusic and the workspace repository."""
    return MatchWorkspace(build_matcher(settings), build_workspace_repository(settings))


def build_acquire_use_case(settings: Settings) -> AcquireWorkspace:
    """Build the acquisition use case with gomusic and the workspace repository."""
    return AcquireWorkspace(
        GomusicDownloader(_gomusic_config(settings)),
        build_workspace_repository(settings),
    )


def _required_path(value: Path | None, name: str) -> Path:
    if value is None:
        msg = f"set {name} in l16a.toml"
        raise ValueError(msg)
    return value


def build_rclone_storage(settings: Settings) -> RcloneStorage:
    """Build the rclone storage adapter from the settings."""
    return RcloneStorage(settings.rclone)


def build_profiles_service(settings: Settings) -> ProfilesService:
    """Build the profile service and import legacy 360RA configs once."""
    input_dir = _required_path(settings.paths.audiost_input, AUDIOST_INPUT_SETTING)
    store = SqlAlchemyProfilesRepository(
        create_session_factory(settings.storage.database),
        input_dir,
    )
    layout = Sony360RAProfileLayout()
    Sony360RAProfileImporter(store, layout, input_dir).import_legacy()
    return ProfilesService(
        store,
        {"360ra": layout},
        {"360ra": Sony360RAProfileMaterializer(input_dir)},
    )


def build_prepare_use_case(settings: Settings) -> PrepareSources:
    """Build the local source preparation use case."""
    root = _required_path(settings.paths.audiost_root, "paths.audiost_root")
    python = _required_path(settings.paths.audiost_python, "paths.audiost_python")
    input_dir = _required_path(settings.paths.audiost_input, AUDIOST_INPUT_SETTING)
    preparer = LocalAudiostPreparer(root, python, SubprocessRunner())
    return PrepareSources(preparer, build_profiles_service(settings), input_dir)


def build_push_use_case(settings: Settings) -> PushWorkspace:
    """Build the use case that uploads audiost input projects to the remote."""
    input_dir = _required_path(settings.paths.audiost_input, AUDIOST_INPUT_SETTING)
    return PushWorkspace(
        build_rclone_storage(settings),
        build_profiles_service(settings),
        input_dir,
        settings.rclone.remote,
    )


def build_separate_use_case(settings: Settings) -> SeparateWorkspace:
    """Build the use case that separates audiost projects on Colab."""
    input_dir = _required_path(settings.paths.audiost_input, AUDIOST_INPUT_SETTING)
    separator = ColabSeparator(settings.colab, settings.rclone)
    return SeparateWorkspace(
        build_rclone_storage(settings),
        separator,
        build_profiles_service(settings),
        input_dir,
        settings.rclone.remote,
        tuple(settings.audiost.models),
    )


def build_pull_use_case(settings: Settings) -> PullWorkspace:
    """Build the use case that downloads separated outputs."""
    output_dir = _required_path(settings.paths.audiost_output, "paths.audiost_output")
    return PullWorkspace(build_rclone_storage(settings), output_dir, settings.rclone.remote)


def build_workspace_use_case() -> BuildWorkspace:
    """Build the workspace build use case with all of its collaborators."""
    return BuildWorkspace(
        build_thumbnail_use_case(),
        build_render_use_case(),
        build_media_probe(),
    )


def build_review_catalog(settings: Settings) -> SqlAlchemyMediaCatalog:
    """Build the database-backed audiost file catalog from the local paths."""
    input_dir = _required_path(settings.paths.audiost_input, AUDIOST_INPUT_SETTING)
    output_dir = _required_path(settings.paths.audiost_output, "paths.audiost_output")
    scanner = AudiostReviewCatalog(input_dir, output_dir)
    return SqlAlchemyMediaCatalog(scanner, create_session_factory(settings.storage.database))


def build_review_store(settings: Settings) -> SqlAlchemyReviewStore:
    """Build the SQLite review store and import legacy review.json files once."""
    factory = create_session_factory(settings.storage.database)
    store = SqlAlchemyReviewStore(factory)
    ReviewJsonImporter(settings.paths.workspaces_in, store, factory).import_legacy()
    return store


def build_review_app(settings: Settings) -> FastAPI:
    """Build the review API with its audiost catalog and static web build."""
    static_dir = Path(__file__).resolve().parents[2] / "web" / "dist"
    catalog: ReviewCatalogPort = build_review_catalog(settings)
    workspaces = build_workspace_repository(settings)
    return create_review_app(
        ReviewServices(
            catalog=catalog,
            workspaces=workspaces,
            review_store=build_review_store(settings),
            set_final_version=SetFinalVersion(catalog, workspaces),
            subtractor=FfmpegAudioSubtractor(catalog),
            profiles=build_profiles_service(settings),
            source_search=build_source_search(settings),
        ),
        static_dir,
    )
