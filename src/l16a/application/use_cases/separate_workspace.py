"""Run audiost separation on Colab for stages pushed to Teldrive."""

from collections.abc import Sequence
from pathlib import Path

from l16a.application.files import relative_sizes, unmatched_remote
from l16a.application.ports.remote_storage import RemoteStorage
from l16a.application.ports.separator import LogCallback, Separator
from l16a.application.selection import select_tracks
from l16a.application.separation import build_separation_plan
from l16a.domain.separation import SeparationPlan
from l16a.domain.workspace import Workspace


class SeparateWorkspace:
    """Verify pushed inputs and run only the missing stages on Colab."""

    def __init__(
        self,
        storage: RemoteStorage,
        separator: Separator,
        input_dir: Path,
        remote_root: str,
        default_models: Sequence[str],
    ) -> None:
        """Store the storage port, separator port, input root and defaults."""
        self._storage = storage
        self._separator = separator
        self._input_dir = input_dir
        self._remote_root = remote_root.rstrip("/")
        self._default_models = tuple(default_models)

    def execute(
        self,
        workspace: Workspace,
        track_number: int | None = None,
        models: Sequence[str] | None = None,
        on_log: LogCallback | None = None,
    ) -> tuple[str, ...]:
        """Verify every selected audiost project was pushed, then separate what is missing."""
        selected_models = tuple(models) if models is not None else self._default_models
        if not selected_models:
            msg = "no models selected"
            raise ValueError(msg)
        plans: list[SeparationPlan] = []
        for track in select_tracks(workspace, track_number):
            audiost_project = workspace.audiost_project_name(track)
            local_files = relative_sizes(self._input_dir / audiost_project)
            remote = f"{self._remote_root}/input/{audiost_project}"
            remote_files = self._storage.list_files(remote)
            if not remote_files:
                msg = f"audiost project {audiost_project!r} is not pushed; run l16a push first"
                raise ValueError(msg)
            missing = unmatched_remote(local_files, remote_files)
            if missing:
                msg = (
                    f"audiost project {audiost_project!r} differs from the remote ({missing[0]}); "
                    "run l16a push again"
                )
                raise ValueError(msg)
            remote_outputs = self._storage.list_files(
                f"{self._remote_root}/output/{audiost_project}"
            )
            plan = build_separation_plan(
                audiost_project,
                self._input_dir / audiost_project,
                selected_models,
                remote_outputs,
            )
            if plan is None:
                if on_log is not None:
                    on_log(f"[l16a] {audiost_project}: outputs complete; skipping\n")
                continue
            plans.append(plan)
        separated: list[str] = []
        for plan in plans:
            if on_log is not None:
                summary = ", ".join(
                    f"{work.model} [{', '.join(stage.value for stage in work.stages)}]"
                    for work in plan.models
                )
                on_log(f"[l16a] plan {plan.audiost_project}: {summary}\n")
            self._separator.separate(plan.audiost_project, plan.models, on_log)
            separated.append(plan.audiost_project)
        return tuple(separated)
