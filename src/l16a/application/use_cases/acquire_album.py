"""Download the resolved sources of an album into audiost input projects."""

from dataclasses import dataclass
from pathlib import Path

from l16a.application.ports.acquire_observer import AcquireObserver
from l16a.application.ports.audio_downloader import AudioDownloader, DownloadRequest
from l16a.application.ports.manifest_writer import ManifestWriter
from l16a.domain.album import Album, SourceRole


@dataclass(frozen=True, slots=True)
class AcquiredFile:
    """One source file downloaded for a track."""

    track_number: int
    project: str
    role: SourceRole
    path: Path


@dataclass(frozen=True, slots=True)
class AcquireResult:
    """Files downloaded and tracks left without any resolved source."""

    files: tuple[AcquiredFile, ...]
    skipped: tuple[int, ...]


class AcquireAlbum:
    """Download every resolved source into its audiost project folder."""

    def __init__(self, downloader: AudioDownloader, writer: ManifestWriter) -> None:
        """Store the downloader and the manifest writer."""
        self._downloader = downloader
        self._writer = writer

    def execute(
        self,
        album: Album,
        manifest: Path,
        input_dir: Path,
        observer: AcquireObserver | None = None,
    ) -> AcquireResult:
        """Download `album` under `input_dir` and return what was written."""
        resolved = album.with_resolved_projects()
        if resolved != album:
            self._writer.save(manifest, resolved)
        files: list[AcquiredFile] = []
        skipped: list[int] = []
        for track in resolved.tracks:
            sources = track.sources.items()
            if not sources:
                skipped.append(track.number)
                continue
            project = resolved.project_name(track)
            project_dir = input_dir / project
            project_dir.mkdir(parents=True, exist_ok=True)
            for role, source in sources:
                if observer is not None:
                    observer.file_started(project, role)
                result = self._downloader.download(
                    DownloadRequest(
                        provider=source.provider,
                        track_id=source.id,
                        output_dir=project_dir,
                        name=role.project_stem,
                    )
                )
                if observer is not None:
                    observer.file_finished(role, result.path)
                files.append(AcquiredFile(track.number, project, role, result.path))
        return AcquireResult(files=tuple(files), skipped=tuple(skipped))
