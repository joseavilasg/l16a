"""Download the resolved sources of an album into audiost input projects."""

from dataclasses import dataclass
from pathlib import Path

from l16a.application.ports.acquire_observer import AcquireObserver
from l16a.application.ports.audio_downloader import AudioDownloader, DownloadRequest
from l16a.application.ports.manifest_writer import ManifestWriter
from l16a.domain.album import Album, SourceRole, TrackSource


@dataclass(frozen=True, slots=True)
class AcquiredFile:
    """One source file downloaded for a track."""

    track_number: int
    project: str
    role: SourceRole
    path: Path
    reused: bool = False


@dataclass(frozen=True, slots=True)
class _AcquireTarget:
    """Folder and identity of one project receiving sources."""

    track_number: int
    project: str
    directory: Path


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
            target = _AcquireTarget(track.number, project, project_dir)
            for role, source in sources:
                files.append(self._acquire_source(target, role, source, observer))
        return AcquireResult(files=tuple(files), skipped=tuple(skipped))

    def _acquire_source(
        self,
        target: _AcquireTarget,
        role: SourceRole,
        source: TrackSource,
        observer: AcquireObserver | None,
    ) -> AcquiredFile:
        existing = _existing_source(target.directory, role)
        if existing is not None:
            if observer is not None:
                observer.file_reused(target.project, role, existing)
            return AcquiredFile(target.track_number, target.project, role, existing, reused=True)
        if observer is not None:
            observer.file_started(target.project, role)
        result = self._downloader.download(
            DownloadRequest(
                provider=source.provider,
                track_id=source.id,
                output_dir=target.directory,
                name=role.project_stem,
            )
        )
        if observer is not None:
            observer.file_finished(role, result.path)
        return AcquiredFile(target.track_number, target.project, role, result.path)


def _existing_source(project_dir: Path, role: SourceRole) -> Path | None:
    matches = sorted(
        path
        for path in project_dir.iterdir()
        if path.is_file()
        and path.stem == role.project_stem
        and path.suffix.lower() in role.source_extensions
        and path.stat().st_size > 0
    )
    if len(matches) > 1:
        names = ", ".join(path.name for path in matches)
        msg = f"multiple source files for {role.value} in {project_dir}: {names}"
        raise ValueError(msg)
    return matches[0] if matches else None
