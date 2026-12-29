"""Build every thumbnail and video of a workspace."""

from pathlib import Path

from l16a.application.ports.build_observer import BuildObserver
from l16a.application.ports.media_probe import MediaProbe
from l16a.application.use_cases.render_thumbnail import RenderThumbnail
from l16a.application.use_cases.render_video import RenderVideo
from l16a.domain.render import RenderSpec
from l16a.domain.thumbnail import ThumbnailSize, ThumbnailSpec
from l16a.domain.workspace import Workspace


class BuildWorkspace:
    """Render a thumbnail and a video for every version of a workspace."""

    def __init__(
        self,
        thumbnails: RenderThumbnail,
        videos: RenderVideo,
        probe: MediaProbe,
    ) -> None:
        """Store the use cases and the probe the build depends on."""
        self._thumbnails = thumbnails
        self._videos = videos
        self._probe = probe

    def execute(
        self,
        workspace: Workspace,
        output_dir: Path,
        size: ThumbnailSize = ThumbnailSize.STANDARD,
        observer: BuildObserver | None = None,
    ) -> list[Path]:
        """Write every thumbnail and video into `output_dir` and return the paths."""
        missing = [track.number for track in workspace.tracks if not track.versions]
        if missing:
            numbers = ", ".join(f"{number:02d}" for number in missing)
            msg = f"tracks without versions: {numbers}"
            raise ValueError(msg)
        output_dir.mkdir(parents=True, exist_ok=True)
        produced: list[Path] = []
        for track in workspace.tracks:
            for version in track.versions:
                stem = workspace.release_name(track, version)
                thumbnail_spec = ThumbnailSpec(
                    cover=track.cover,
                    title=track.title,
                    label=version.label,
                    width=size.width,
                )
                thumbnail_path = (
                    output_dir / f"{stem} - {thumbnail_spec.width}x{thumbnail_spec.height}.png"
                )
                self._thumbnails.execute(thumbnail_spec, thumbnail_path)

                video_path = output_dir / f"{stem}.mp4"
                duration = self._probe.duration(version.audio)
                if observer is not None:
                    observer.version_started(stem, duration)
                result = self._videos.execute(
                    RenderSpec(
                        image=thumbnail_path,
                        audio=version.audio,
                        output=video_path,
                    ),
                    observer.progress if observer is not None else None,
                )
                if observer is not None:
                    observer.version_finished(result)
                produced.extend((thumbnail_path, video_path))
        return produced
