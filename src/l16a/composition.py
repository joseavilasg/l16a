"""Composition root for the command-line interface."""

from l16a.application.ports.manifest_loader import ManifestLoader
from l16a.application.ports.media_probe import MediaProbe
from l16a.application.ports.track_matcher import TrackMatcher
from l16a.application.use_cases.acquire_album import AcquireAlbum
from l16a.application.use_cases.build_album import BuildAlbum
from l16a.application.use_cases.match_album import MatchAlbum
from l16a.application.use_cases.render_thumbnail import RenderThumbnail
from l16a.application.use_cases.render_video import RenderVideo
from l16a.infra.ffmpeg.loudness import FfmpegLoudnessAnalyzer
from l16a.infra.ffmpeg.probe import FfprobeMediaProbe
from l16a.infra.ffmpeg.video import FfmpegVideoRenderer
from l16a.infra.gomusic import GomusicConfig, GomusicDownloader, GomusicMatcher
from l16a.infra.settings import Settings
from l16a.infra.thumbnails.pillow_renderer import PillowThumbnailRenderer
from l16a.infra.yaml_manifest import YamlManifestLoader, YamlManifestWriter


def build_thumbnail_use_case() -> RenderThumbnail:
    """Build the thumbnail use case with its Pillow renderer."""
    return RenderThumbnail(PillowThumbnailRenderer())


def build_render_use_case() -> RenderVideo:
    """Build the video use case with its ffmpeg adapters."""
    return RenderVideo(FfmpegLoudnessAnalyzer(), FfmpegVideoRenderer())


def build_media_probe() -> MediaProbe:
    """Build the probe used to size the progress line."""
    return FfprobeMediaProbe()


def build_manifest_loader() -> ManifestLoader:
    """Build the loader that reads album manifests from YAML."""
    return YamlManifestLoader()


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


def build_match_use_case(settings: Settings) -> MatchAlbum:
    """Build the match use case with gomusic and the YAML manifest writer."""
    return MatchAlbum(build_matcher(settings), YamlManifestWriter())


def build_acquire_use_case(settings: Settings) -> AcquireAlbum:
    """Build the acquisition use case with gomusic and the YAML manifest writer."""
    return AcquireAlbum(GomusicDownloader(_gomusic_config(settings)), YamlManifestWriter())


def build_album_use_case() -> BuildAlbum:
    """Build the album build use case with all of its collaborators."""
    return BuildAlbum(
        build_thumbnail_use_case(),
        build_render_use_case(),
        build_media_probe(),
    )
