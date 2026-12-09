"""Command-line interface for l16a."""

import typer

from l16a import __version__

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


def main() -> None:
    """Run the command-line interface."""
    app()
