"""Composition root for the command-line interface."""

from l16a.application.ports.manifest_loader import ManifestLoader
from l16a.application.ports.media_probe import MediaProbe
from l16a.application.use_cases.build_album import BuildAlbum
from l16a.application.use_cases.render_thumbnail import RenderThumbnail
from l16a.application.use_cases.render_video import RenderVideo
from l16a.infra.ffmpeg.loudness import FfmpegLoudnessAnalyzer
from l16a.infra.ffmpeg.probe import FfprobeMediaProbe
from l16a.infra.ffmpeg.video import FfmpegVideoRenderer
from l16a.infra.thumbnails.pillow_renderer import PillowThumbnailRenderer
from l16a.infra.yaml_manifest import YamlManifestLoader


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


def build_album_use_case() -> BuildAlbum:
    """Build the album build use case with all of its collaborators."""
    return BuildAlbum(
        build_thumbnail_use_case(),
        build_render_use_case(),
        build_media_probe(),
    )
