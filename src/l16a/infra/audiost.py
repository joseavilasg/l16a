"""Local audiost invocation for Dolby Atmos preparation."""

from pathlib import Path

from l16a.infra.process import CommandRunner, ensure_success


class LocalAudiostPreparer:
    """Run audiost's `--dolby-generation-only` locally with the Windows DRP."""

    def __init__(self, root: Path, python: Path, runner: CommandRunner) -> None:
        """Store the audiost checkout, its interpreter and the command runner."""
        self._root = root
        self._python = python
        self._runner = runner

    def prepare(self, project: str, *, force: bool = False) -> None:
        """Run audiost's Dolby preparation for `project`."""
        script = self._root / "index.py"
        if not script.is_file():
            msg = f"audiost index.py not found under {self._root}"
            raise FileNotFoundError(msg)
        if not self._python.is_file():
            msg = f"audiost Python not found: {self._python}"
            raise FileNotFoundError(msg)
        arguments = [
            str(self._python),
            "index.py",
            "--project",
            project,
            "--dolby-generation-only",
        ]
        if force:
            arguments.append("--force-atmos")
        output = self._runner.run(arguments, cwd=self._root)
        ensure_success(output, arguments)
