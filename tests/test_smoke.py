"""Smoke tests for the package skeleton."""

from typer.testing import CliRunner

from l16a import __version__
from l16a.presentation.cli import app


def test_package_exposes_its_version() -> None:
    """The package metadata and the CLI share one version."""
    assert __version__ == "0.1.0"


def test_version_command_prints_the_package_version() -> None:
    """The CLI starts and reports the installed version."""
    result = CliRunner().invoke(app, ["version"])

    assert result.exit_code == 0
    assert result.stdout.strip() == __version__
