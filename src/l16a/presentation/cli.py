"""Command-line interface for l16a."""

from pathlib import Path

import typer

from l16a import __version__
from l16a.composition import build_thumbnail_use_case
from l16a.domain.thumbnail import ThumbnailLabel, ThumbnailSize, ThumbnailSpec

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


def main() -> None:
    """Run the command-line interface."""
    app()
