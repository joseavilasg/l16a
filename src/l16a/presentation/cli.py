"""Command-line interface for l16a."""

from pathlib import Path

import typer

from l16a import __version__
from l16a.composition import (
    build_album_use_case,
    build_manifest_loader,
    build_media_probe,
    build_render_use_case,
    build_thumbnail_use_case,
)
from l16a.domain.render import RenderSpec
from l16a.domain.thumbnail import ThumbnailLabel, ThumbnailSize, ThumbnailSpec
from l16a.presentation.progress import BuildProgress, LineProgress, render_summary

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


@app.command()
def build(
    manifest: Path = typer.Option(
        ...,
        "--manifest",
        exists=True,
        dir_okay=False,
        readable=True,
        help="Album manifest YAML.",
    ),
    out: Path = typer.Option(
        Path("out"),
        "--out",
        file_okay=False,
        help="Directory for the generated files.",
    ),
    size: ThumbnailSize = typer.Option(
        ThumbnailSize.STANDARD,
        "--size",
        case_sensitive=False,
        help="Thumbnail resolution; the video adopts its frame size.",
    ),
) -> None:
    """Build every thumbnail and video listed in an album manifest."""
    try:
        album = build_manifest_loader().load(manifest)
    except ValueError as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(code=1) from error

    versions = sum(len(track.versions) for track in album.tracks)
    typer.echo(
        f"Building {album.artist} - {album.title}: "
        f"{len(album.tracks)} track(s), {versions} version(s)"
    )
    produced = build_album_use_case().execute(album, out, size, BuildProgress())
    typer.echo(f"Done: {len(produced)} files in {out}")


def main() -> None:
    """Run the command-line interface."""
    app()
