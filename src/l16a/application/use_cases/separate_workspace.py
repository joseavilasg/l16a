"""Run audiost separation on Colab for stages pushed to Teldrive."""

from collections.abc import Sequence
from pathlib import Path

from l16a.application.files import relative_sizes, unmatched_remote
from l16a.application.ports.profiles import ProfileStageSync
from l16a.application.ports.remote_storage import RemoteStorage
from l16a.application.ports.separator import LogCallback, Separator
from l16a.application.selection import select_tracks
from l16a.application.separation import build_separation_plan, local_stages
from l16a.domain.separation import SeparationPlan, Stage
from l16a.domain.workspace import Workspace


class SeparateWorkspace:
    """Verify pushed inputs and run only the missing stages on Colab."""

    def __init__(  # noqa: PLR0913, PLR0917
        self,
        storage: RemoteStorage,
        separator: Separator,
        profiles: ProfileStageSync,
        input_dir: Path,
        remote_root: str,
        default_models: Sequence[str],
    ) -> None:
        """Store the storage, separator and profiles ports, input root and defaults."""
        self._storage = storage
        self._separator = separator
        self._profiles = profiles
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
        plans = self._collect_plans(workspace, track_number, selected_models, on_log)
        return self._run_plans(plans, on_log)

    def _collect_plans(
        self,
        workspace: Workspace,
        track_number: int | None,
        selected_models: tuple[str, ...],
        on_log: LogCallback | None,
    ) -> list[SeparationPlan]:
        plans: list[SeparationPlan] = []
        for track in select_tracks(workspace, track_number):
            audiost_project = workspace.audiost_project_name(track)
            self._profiles.materialize(audiost_project)
            project_dir = self._input_dir / audiost_project
            self._verify_remote_input(audiost_project, project_dir)
            plan = self._build_plan(audiost_project, project_dir, selected_models)
            if plan is None:
                if on_log is not None:
                    on_log(f"[l16a] {audiost_project}: outputs complete; skipping\n")
                continue
            plans.append(plan)
        return plans

    def _verify_remote_input(self, audiost_project: str, project_dir: Path) -> None:
        local_files = relative_sizes(project_dir)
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

    def _build_plan(
        self,
        audiost_project: str,
        project_dir: Path,
        selected_models: tuple[str, ...],
    ) -> SeparationPlan | None:
        remote_outputs = self._storage.list_files(f"{self._remote_root}/output/{audiost_project}")
        profile_names = self._profiles.active_names(audiost_project, "360ra")
        if Stage.SONY360RA in local_stages(project_dir) and not profile_names:
            msg = f"no 360RA profiles configured for audiost project {audiost_project!r}"
            raise ValueError(msg)
        return build_separation_plan(
            audiost_project,
            project_dir,
            selected_models,
            remote_outputs,
            profile_names,
        )

    def _run_plans(
        self,
        plans: Sequence[SeparationPlan],
        on_log: LogCallback | None,
    ) -> tuple[str, ...]:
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
