"""Download the resolved sources of a workspace into audiost input folders."""

from dataclasses import dataclass
from pathlib import Path

from l16a.application.ports.acquire_observer import AcquireObserver
from l16a.application.ports.audio_downloader import AudioDownloader, DownloadRequest
from l16a.application.ports.workspace_repository import WorkspaceRepository
from l16a.domain.workspace import SourceRole, TrackSource, Workspace


@dataclass(frozen=True, slots=True)
class AcquiredFile:
    """One source file downloaded for a track."""

    track_number: int
    audiost_project: str
    role: SourceRole
    path: Path
    reused: bool = False


@dataclass(frozen=True, slots=True)
class _AcquireTarget:
    """Folder and identity of one audiost project receiving sources."""

    track_number: int
    audiost_project: str
    directory: Path


@dataclass(frozen=True, slots=True)
class AcquireResult:
    """Files downloaded and tracks left without any resolved source."""

    files: tuple[AcquiredFile, ...]
    skipped: tuple[int, ...]


class AcquireWorkspace:
    """Download every resolved source into its audiost project folder."""

    def __init__(self, downloader: AudioDownloader, workspaces: WorkspaceRepository) -> None:
        """Store the downloader and the workspace repository."""
        self._downloader = downloader
        self._workspaces = workspaces

    def execute(
        self,
        workspace: Workspace,
        workspace_slug: str,
        input_dir: Path,
        observer: AcquireObserver | None = None,
    ) -> AcquireResult:
        """Download `workspace` into audiost projects under `input_dir`."""
        resolved = workspace.with_resolved_audiost_projects()
        if resolved != workspace:
            self._workspaces.save(workspace_slug, resolved)
        files: list[AcquiredFile] = []
        skipped: list[int] = []
        for track in resolved.tracks:
            sources = track.sources.items()
            if not sources:
                skipped.append(track.number)
                continue
            audiost_project = resolved.audiost_project_name(track)
            project_dir = input_dir / audiost_project
            project_dir.mkdir(parents=True, exist_ok=True)
            target = _AcquireTarget(track.number, audiost_project, project_dir)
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
                observer.file_reused(target.audiost_project, role, existing)
            return AcquiredFile(
                target.track_number,
                target.audiost_project,
                role,
                existing,
                reused=True,
            )
        if observer is not None:
            observer.file_started(target.audiost_project, role)
        result = self._downloader.download(
            DownloadRequest(
                provider=source.provider,
                track_id=source.id,
                output_dir=target.directory,
                name=role.source_stem,
            )
        )
        if observer is not None:
            observer.file_finished(role, result.path)
        return AcquiredFile(
            target.track_number,
            target.audiost_project,
            role,
            result.path,
        )


def _existing_source(project_dir: Path, role: SourceRole) -> Path | None:
    matches = sorted(
        path
        for path in project_dir.iterdir()
        if path.is_file()
        and path.stem == role.source_stem
        and path.suffix.lower() in role.source_extensions
        and path.stat().st_size > 0
    )
    if len(matches) > 1:
        names = ", ".join(path.name for path in matches)
        msg = f"multiple source files for {role.value} in {project_dir}: {names}"
        raise ValueError(msg)
    return matches[0] if matches else None
