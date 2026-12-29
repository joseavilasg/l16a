"""Command-line interface for l16a."""

import sys
from pathlib import Path
from typing import Final

import typer
import uvicorn

from l16a import __version__
from l16a.application.use_cases.acquire_workspace import AcquireResult
from l16a.composition import (
    build_acquire_use_case,
    build_manifest_loader,
    build_match_use_case,
    build_media_probe,
    build_prepare_use_case,
    build_pull_use_case,
    build_push_use_case,
    build_render_use_case,
    build_review_app,
    build_separate_use_case,
    build_settings,
    build_thumbnail_use_case,
    build_workspace_use_case,
)
from l16a.domain.match import (
    DEFAULT_PROVIDERS,
    MatchReport,
    MatchResolution,
    MatchStatus,
)
from l16a.domain.render import RenderSpec
from l16a.domain.thumbnail import ThumbnailLabel, ThumbnailSize, ThumbnailSpec
from l16a.domain.workspace import Workspace
from l16a.infra.settings import Settings
from l16a.presentation.progress import (
    AcquireProgress,
    BuildProgress,
    LineProgress,
    TransferProgress,
    render_summary,
)

MANIFEST_NAME: Final = "workspace.yaml"
INVALID_WORKSPACE_CHARS: Final = '/\\:*?"<>|'
WORKSPACE_ARG_HELP: Final = "Workspace folder name under the input directory."

app = typer.Typer(
    add_completion=False,
    no_args_is_help=True,
    help="L16A - Let's hear it again. Orchestration for music separation and publishing.",
)


@app.callback()
def root() -> None:
    """Orchestration for music separation and publishing."""


@app.command()
def version() -> None:
    """Print the installed version."""
    typer.echo(__version__)


@app.command()
def thumbnail(
    cover: Path = typer.Option(
        ...,
        "--cover",
        exists=True,
        dir_okay=False,
        readable=True,
        help="Cover image used for the background and the square artwork.",
    ),
    title: str = typer.Option(..., "--title", help="Song title printed on the right."),
    label: ThumbnailLabel = typer.Option(
        ...,
        "--label",
        case_sensitive=False,
        help="Content label printed in the left bar.",
    ),
    out: Path = typer.Option(..., "--out", dir_okay=False, help="Destination image path."),
    size: ThumbnailSize = typer.Option(
        ThumbnailSize.STANDARD,
        "--size",
        case_sensitive=False,
        help="Output resolution; the file extension picks the format.",
    ),
) -> None:
    """Render a v2 thumbnail."""
    spec = ThumbnailSpec(cover=cover, title=title, label=label, width=size.width)
    result = build_thumbnail_use_case().execute(spec, out)
    typer.echo(result)


@app.command()
def render(
    image: Path = typer.Option(
        ...,
        "--image",
        exists=True,
        dir_okay=False,
        readable=True,
        help="Still image used for every frame.",
    ),
    audio: Path = typer.Option(
        ...,
        "--audio",
        exists=True,
        dir_okay=False,
        readable=True,
        help="Audio track placed under the image.",
    ),
    out: Path = typer.Option(..., "--out", dir_okay=False, help="Destination MP4 path."),
    target_lufs: float = typer.Option(-14.0, "--target-lufs", help="Integrated loudness to hit."),
    true_peak: float = typer.Option(-1.0, "--true-peak", help="Limiter ceiling in dBTP."),
    gain: float | None = typer.Option(
        None,
        "--gain",
        help="Constant gain in dB; skips the measurement when set.",
    ),
) -> None:
    """Render a still-image video at a measured loudness."""
    spec = RenderSpec(
        image=image,
        audio=audio,
        output=out,
        target_lufs=target_lufs,
        true_peak_db=true_peak,
        gain_db=gain,
    )

    if gain is None:
        typer.echo(f"Measuring loudness of {audio.name}...")
    probe = build_media_probe()
    progress = LineProgress(probe.duration(audio), f"Encoding  {out.name}")
    result = build_render_use_case().execute(spec, progress)
    progress.finish(render_summary(result))


def _validate_workspace_name(workspace: str) -> None:
    if (
        not workspace
        or workspace in {".", ".."}
        or workspace != workspace.strip()
        or any(char in workspace for char in INVALID_WORKSPACE_CHARS)
    ):
        typer.echo(f"invalid workspace name: {workspace!r}", err=True)
        raise typer.Exit(code=1)


def _resolve_workspace(settings: Settings, workspace: str) -> tuple[Workspace, Path]:
    _validate_workspace_name(workspace)
    manifest = (settings.paths.workspaces_in / workspace / MANIFEST_NAME).resolve()
    if not manifest.is_file():
        typer.echo(f"workspace manifest not found: {manifest}", err=True)
        raise typer.Exit(code=1)
    try:
        return build_manifest_loader().load(manifest), manifest
    except ValueError as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error


@app.command()
def build(
    workspace: str = typer.Argument(..., help=WORKSPACE_ARG_HELP),
    size: ThumbnailSize = typer.Option(
        ThumbnailSize.STANDARD,
        "--size",
        case_sensitive=False,
        help="Thumbnail resolution; the video adopts its frame size.",
    ),
) -> None:
    """Build every thumbnail and video listed in a workspace manifest."""
    settings = build_settings()
    workspace_data, _ = _resolve_workspace(settings, workspace)
    out = settings.paths.workspaces_out / workspace

    versions = sum(len(track.versions) for track in workspace_data.tracks)
    typer.echo(
        f"Building {workspace_data.name}: "
        f"{len(workspace_data.tracks)} track(s), {versions} version(s)"
    )
    try:
        produced = build_workspace_use_case().execute(workspace_data, out, size, BuildProgress())
    except ValueError as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error
    typer.echo(f"Done: {len(produced)} files in {out}")


@app.command()
def match(
    workspace: str = typer.Argument(..., help=WORKSPACE_ARG_HELP),
    providers: str = typer.Option(
        ",".join(DEFAULT_PROVIDERS),
        "--providers",
        help="Comma-separated providers in priority order.",
    ),
    force: bool = typer.Option(
        False,
        "--force",
        help="Replace provider ids already stored in the manifest.",
    ),
) -> None:
    """Resolve studio, Atmos and 360RA ids for every track of a workspace."""
    provider_list = tuple(item.strip().lower() for item in providers.split(",") if item.strip())
    if not provider_list:
        typer.echo("no providers given", err=True)
        raise typer.Exit(code=1)
    settings = build_settings()
    workspace_data, manifest = _resolve_workspace(settings, workspace)
    typer.echo(f"Matching {workspace_data.name} with {', '.join(provider_list)}...")
    try:
        report = build_match_use_case(settings).execute(
            workspace_data,
            manifest,
            provider_list,
            force=force,
        )
    except (RuntimeError, ValueError) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error
    echo_match_report(report)
    typer.echo(f"Manifest updated: {manifest}")


def echo_match_report(report: MatchReport) -> None:
    """Print the provider states and the resolution of every track."""
    typer.echo("Providers:")
    for provider in report.providers:
        suffix = f" ({provider.reason})" if provider.reason else ""
        typer.echo(f"  {provider.name}: {provider.state.value}{suffix}")
    for track in report.tracks:
        typer.echo(f"{track.number:02d}. {track.title}")
        echo_resolution("studio", track.studio)
        echo_resolution("atmos", track.atmos)
        echo_resolution("360ra", track.sony_360ra)


def echo_resolution(label: str, resolution: MatchResolution) -> None:
    """Print one role resolution for a track."""
    if resolution.status is MatchStatus.MATCHED:
        detail = f"  {resolution.quality}" if resolution.quality else ""
        typer.echo(f"  {label:<7} matched    {resolution.provider} {resolution.id}{detail}")
        return
    if resolution.status is MatchStatus.AMBIGUOUS:
        typer.echo(f"  {label:<7} ambiguous ({len(resolution.candidates)} candidates)")
        for candidate in resolution.candidates:
            album = f" [{candidate.album}]" if candidate.album else ""
            quality = f"  {candidate.quality}" if candidate.quality else ""
            typer.echo(
                f"    {candidate.provider} {candidate.id}  {candidate.title}{album}{quality}"
            )
        return
    typer.echo(f"  {label:<7} missing")


@app.command()
def acquire(
    workspace: str = typer.Argument(..., help=WORKSPACE_ARG_HELP),
    input_dir: Path | None = typer.Option(
        None,
        "--input",
        file_okay=False,
        help="audiost input directory; defaults to paths.audiost_input in l16a.toml.",
    ),
) -> None:
    """Download resolved sources into audiost project folders."""
    settings = build_settings()
    workspace_data, manifest = _resolve_workspace(settings, workspace)
    root = input_dir if input_dir is not None else settings.paths.audiost_input
    if root is None:
        typer.echo("pass --input or set paths.audiost_input in l16a.toml", err=True)
        raise typer.Exit(code=1)

    typer.echo(f"Acquiring {workspace_data.name} into {root}")
    try:
        result = build_acquire_use_case(settings).execute(
            workspace_data,
            manifest,
            root,
            AcquireProgress(),
        )
    except (RuntimeError, ValueError) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error
    for number in result.skipped:
        typer.echo(f"Track {number:02d}: no resolved sources; skipped")
    _echo_acquire_summary(result)


def _echo_acquire_summary(result: AcquireResult) -> None:
    """Print the acquired file count and the reused existing files."""
    typer.echo(f"Done: {len(result.files)} files")
    reused = sum(1 for item in result.files if item.reused)
    if reused:
        typer.echo(f"Reused: {reused} existing file(s)")


def _echo_prep_line(line: str) -> None:
    """Print one line from local preparation with a small indent."""
    typer.echo(f"  {line}")


def _parse_models(value: str | None, default: tuple[str, ...]) -> tuple[str, ...]:
    if value is None:
        return default
    return tuple(item.strip() for item in value.split(",") if item.strip())


@app.command()
def prepare(
    workspace: str = typer.Argument(..., help=WORKSPACE_ARG_HELP),
    track: int | None = typer.Option(None, "--track", min=1, help="Track number to prepare."),
    force: bool = typer.Option(
        False,
        "--force",
        help="Regenerate the Dolby work artifacts even when they exist.",
    ),
) -> None:
    """Generate audiost Dolby and 360RA work artifacts locally."""
    settings = build_settings()
    workspace_data, _ = _resolve_workspace(settings, workspace)
    typer.echo(f"Preparing {workspace_data.name} locally")
    try:
        result = build_prepare_use_case(settings).execute(
            workspace_data, track, force=force, on_output=_echo_prep_line
        )
    except (RuntimeError, ValueError, FileNotFoundError) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error
    for audiost_project in result.prepared:
        typer.echo(f"Prepared: {audiost_project}")
    for audiost_project in result.skipped:
        typer.echo(f"Skipped (no Dolby or 360RA source): {audiost_project}")
    typer.echo(f"Done: {len(result.prepared)} audiost project(s)")


@app.command()
def push(
    workspace: str = typer.Argument(..., help=WORKSPACE_ARG_HELP),
    track: int | None = typer.Option(None, "--track", min=1, help="Track number to push."),
) -> None:
    """Upload each selected audiost input project to the remote storage."""
    settings = build_settings()
    workspace_data, _ = _resolve_workspace(settings, workspace)
    typer.echo(f"Pushing {workspace_data.name} to {settings.rclone.remote}")
    progress = TransferProgress("Uploading")
    try:
        pushed = build_push_use_case(settings).execute(workspace_data, track, on_stats=progress)
    except (RuntimeError, ValueError, FileNotFoundError) as error:
        progress.finish("")
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error
    progress.finish(f"Done: {len(pushed)} audiost project(s) pushed")


@app.command()
def separate(
    workspace: str = typer.Argument(..., help=WORKSPACE_ARG_HELP),
    track: int | None = typer.Option(None, "--track", min=1, help="Track number to separate."),
    models: str | None = typer.Option(
        None,
        "--models",
        help="Comma-separated audiost model names; defaults to audiost.models.",
    ),
) -> None:
    """Run audiost on Colab for audiost projects already pushed to the remote."""
    settings = build_settings()
    workspace_data, _ = _resolve_workspace(settings, workspace)
    model_list = _parse_models(models, tuple(settings.audiost.models))
    typer.echo(f"Separating {workspace_data.name} on Colab")

    def echo_log(chunk: str) -> None:
        typer.echo(chunk, nl=False)

    try:
        projects = build_separate_use_case(settings).execute(
            workspace_data, track, model_list, echo_log
        )
    except (RuntimeError, ValueError, FileNotFoundError) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error
    typer.echo(f"Done: {len(projects)} audiost project(s) separated")


@app.command()
def pull(
    workspace: str = typer.Argument(..., help=WORKSPACE_ARG_HELP),
    track: int | None = typer.Option(None, "--track", min=1, help="Track number to pull."),
    model: str | None = typer.Option(
        None,
        "--model",
        help="Only download the outputs of this model.",
    ),
) -> None:
    """Download separated outputs from the remote storage."""
    settings = build_settings()
    workspace_data, _ = _resolve_workspace(settings, workspace)
    typer.echo(f"Pulling {workspace_data.name} from {settings.rclone.remote}")
    progress = TransferProgress("Downloading")
    try:
        result = build_pull_use_case(settings).execute(
            workspace_data, track, model, on_stats=progress
        )
    except (RuntimeError, ValueError, FileNotFoundError) as error:
        progress.finish("")
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error
    output = settings.paths.audiost_output
    progress.finish(f"Done: {result.files} file(s) in {output}")


@app.command()
def run(
    workspace: str = typer.Argument(..., help=WORKSPACE_ARG_HELP),
    track: int | None = typer.Option(None, "--track", min=1, help="Track number to process."),
    models: str | None = typer.Option(
        None,
        "--models",
        help="Comma-separated audiost model names; defaults to audiost.models.",
    ),
    providers: str = typer.Option(
        ",".join(DEFAULT_PROVIDERS),
        "--providers",
        help="Comma-separated providers in priority order.",
    ),
    rematch: bool = typer.Option(
        False,
        "--rematch",
        help="Replace provider ids already stored in the manifest.",
    ),
    force_prepare: bool = typer.Option(
        False,
        "--force-prepare",
        help="Regenerate the Dolby work artifacts even when they exist.",
    ),
) -> None:
    """Run match, acquire, prepare, push, separate and pull in order."""
    settings = build_settings()
    workspace_data, manifest = _resolve_workspace(settings, workspace)
    provider_list = tuple(item.strip().lower() for item in providers.split(",") if item.strip())
    if not provider_list:
        typer.echo("no providers given", err=True)
        raise typer.Exit(code=1)
    input_dir = settings.paths.audiost_input
    if input_dir is None:
        typer.echo("set paths.audiost_input in l16a.toml", err=True)
        raise typer.Exit(code=1)
    try:
        if rematch or any(track_item.sources.is_empty() for track_item in workspace_data.tracks):
            typer.echo(f"Matching {workspace_data.name} with {', '.join(provider_list)}...")
            report = build_match_use_case(settings).execute(
                workspace_data, manifest, provider_list, force=rematch
            )
            echo_match_report(report)
            workspace_data = build_manifest_loader().load(manifest)
        typer.echo(f"Acquiring {workspace_data.name} into {input_dir}")
        acquired = build_acquire_use_case(settings).execute(
            workspace_data, manifest, input_dir, AcquireProgress()
        )
        for number in acquired.skipped:
            typer.echo(f"Track {number:02d}: no resolved sources; skipped")
        _echo_acquire_summary(acquired)
        workspace_data = build_manifest_loader().load(manifest)
        typer.echo(f"Preparing {workspace_data.name} locally")
        prepared = build_prepare_use_case(settings).execute(
            workspace_data, track, force=force_prepare, on_output=_echo_prep_line
        )
        for audiost_project in prepared.skipped:
            typer.echo(f"Skipped (no Dolby or 360RA source): {audiost_project}")
        typer.echo(f"Done: {len(prepared.prepared)} audiost project(s)")
        upload = TransferProgress("Uploading")
        pushed = build_push_use_case(settings).execute(workspace_data, track, on_stats=upload)
        upload.finish(f"Done: {len(pushed)} audiost project(s) pushed")
        model_list = _parse_models(models, tuple(settings.audiost.models))
        typer.echo(f"Separating {workspace_data.name} on Colab")

        def echo_log(chunk: str) -> None:
            typer.echo(chunk, nl=False)

        separated = build_separate_use_case(settings).execute(
            workspace_data, track, model_list, echo_log
        )
        typer.echo(f"Done: {len(separated)} audiost project(s) separated")
        download = TransferProgress("Downloading")
        pulled = build_pull_use_case(settings).execute(
            workspace_data, track, None, on_stats=download
        )
        output = settings.paths.audiost_output
        download.finish(f"Done: {pulled.files} file(s) in {output}")
    except (RuntimeError, ValueError, FileNotFoundError) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error


@app.command()
def review(
    host: str = typer.Option("127.0.0.1", "--host", help="Host to bind the local review server."),
    port: int = typer.Option(8000, "--port", help="Port to bind the local review server."),
) -> None:
    """Serve the local review screen API and built frontend."""
    settings = build_settings()
    try:
        review_app = build_review_app(settings)
    except (FileNotFoundError, ValueError) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error
    typer.echo(f"Review screen: http://{host}:{port}")
    uvicorn.run(review_app, host=host, port=port)


def _configure_output_streams() -> None:
    """Replace characters the output encoding cannot represent."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(errors="replace")


def main() -> None:
    """Run the command-line interface."""
    _configure_output_streams()
    app()
