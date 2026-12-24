"""Local audiost invocations for Dolby Atmos and 360RA preparation."""

from pathlib import Path

from l16a.application.ports.source_preparer import OutputCallback
from l16a.infra.process import CommandRunner, ensure_success


class LocalAudiostPreparer:
    """Run audiost's local source-generation flags against the local checkout."""

    def __init__(self, root: Path, python: Path, runner: CommandRunner) -> None:
        """Store the audiost checkout, its interpreter and the command runner."""
        self._root = root
        self._python = python
        self._runner = runner

    def _run(
        self,
        project: str,
        flags: list[str],
        on_output: OutputCallback | None = None,
    ) -> None:
        script = self._root / "index.py"
        if not script.is_file():
            msg = f"audiost index.py not found under {self._root}"
            raise FileNotFoundError(msg)
        if not self._python.is_file():
            msg = f"audiost Python not found: {self._python}"
            raise FileNotFoundError(msg)
        arguments = [str(self._python), "index.py", "--project", project, *flags]
        output = self._runner.run(arguments, cwd=self._root, on_output=on_output)
        ensure_success(output, arguments)

    def prepare_dolby(
        self,
        project: str,
        *,
        force: bool = False,
        on_output: OutputCallback | None = None,
    ) -> None:
        """Run audiost's Dolby preparation for `project`."""
        flags = ["--dolby-generation-only"]
        if force:
            flags.append("--force-atmos")
        self._run(project, flags, on_output)

    def prepare_360ra(self, project: str, *, on_output: OutputCallback | None = None) -> None:
        """Run audiost's 360RA channel, pair and local profile assembly for `project`."""
        self._run(project, ["--360ra-generation-only"], on_output)
