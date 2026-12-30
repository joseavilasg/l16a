"""Detect local sources and compute what separation still needs to run."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path

from l16a.domain.separation import ModelWork, SeparationPlan, Stage

STUDIO_EXTS = frozenset({".flac", ".wav", ".mp3", ".m4a"})
SONY360RA_EXTS = frozenset({".mp4", ".m4a", ".mhas"})


def local_stages(project_dir: Path) -> tuple[Stage, ...]:
    """Return the source stages available in a local project folder."""
    has_studio = False
    has_atmos = False
    has_sony360ra = False
    for path in project_dir.iterdir():
        if not path.is_file():
            continue
        suffix = path.suffix.lower()
        stem = path.stem.lower()
        if suffix in STUDIO_EXTS and stem.startswith("studio"):
            has_studio = True
        elif suffix == ".m4a" and stem.startswith("dolby"):
            has_atmos = True
        elif suffix in SONY360RA_EXTS and stem.startswith("360ra"):
            has_sony360ra = True
    stages: list[Stage] = []
    if has_studio:
        stages.append(Stage.STUDIO)
    if has_atmos:
        stages.append(Stage.ATMOS)
    if has_sony360ra:
        stages.append(Stage.SONY360RA)
    return tuple(stages)


STAGE_MARKER_FILENAME = "stage_complete.json"
STAGE_DIRS = {
    Stage.STUDIO: "studio",
    Stage.ATMOS: "atmos",
    Stage.SONY360RA: "360ra/pairs",
}


def stage_marker_path(model: str, stage: Stage) -> str:
    """Return the remote completion marker path for one model and stage."""
    return f"{model}/{STAGE_DIRS[stage]}/{STAGE_MARKER_FILENAME}"


def stage_outputs(project: str, model: str, stage: Stage) -> tuple[str, ...]:
    """Return the expected final remote paths for a studio or Atmos stage."""
    suffix = f"{project}_{model}.wav"
    outputs: list[str] = []
    if stage is Stage.STUDIO:
        base = f"{model}/studio/postprocessed"
        outputs.extend(
            (
                f"{base}/studio_instrumental_mix_{suffix}",
                f"{base}/studio_vocals_mix_{suffix}",
                f"{base}/minus_vocals_composed/studio_minus_all_vocals_{suffix}",
            )
        )
    elif stage is Stage.ATMOS:
        base = f"{model}/atmos/postprocessed"
        outputs.extend(
            (
                f"{base}/all_variants_instrumental_mix_{suffix}",
                f"{base}/all_variants_vocals_mix_{suffix}",
            )
        )
    else:
        msg = "360RA completion is measured by the stage marker or legacy profiles"
        raise ValueError(msg)
    return tuple(outputs)


def _legacy_outputs(
    project: str, model: str, stage: Stage, profiles: Sequence[str]
) -> tuple[str, ...]:
    if stage is not Stage.SONY360RA:
        return stage_outputs(project, model, stage)
    if not profiles:
        return ()
    suffix = f"{project}_{model}.wav"
    outputs: list[str] = []
    for profile in profiles:
        base = f"{model}/360ra/{profile}/postprocessed"
        outputs.extend(
            (
                f"{base}/all_variants_instrumental_mix_{suffix}",
                f"{base}/all_variants_vocals_mix_{suffix}",
            )
        )
    return tuple(outputs)


def stage_complete(
    remote_outputs: Mapping[str, int],
    project: str,
    model: str,
    stage: Stage,
    profiles: Sequence[str] = (),
) -> bool:
    """Return whether one stage is complete, preferring the completion marker."""
    if remote_outputs.get(stage_marker_path(model, stage), 0) > 0:
        return True
    expected = _legacy_outputs(project, model, stage, profiles)
    return bool(expected) and all(remote_outputs.get(path, 0) > 0 for path in expected)


def build_separation_plan(
    audiost_project: str,
    project_dir: Path,
    models: Sequence[str],
    remote_outputs: Mapping[str, int],
    profiles: Sequence[str] = (),
) -> SeparationPlan | None:
    """Return the missing stages per model, or None when everything is complete."""
    stages = local_stages(project_dir)
    if not stages:
        return None
    profile_names = tuple(profiles) if Stage.SONY360RA in stages else ()
    work: list[ModelWork] = []
    for model in models:
        missing = tuple(
            stage
            for stage in stages
            if not stage_complete(remote_outputs, audiost_project, model, stage, profile_names)
        )
        if missing:
            work.append(ModelWork(model=model, stages=missing))
    if not work:
        return None
    return SeparationPlan(audiost_project=audiost_project, models=tuple(work))
