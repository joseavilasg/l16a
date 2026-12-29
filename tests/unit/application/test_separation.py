"""Tests for stage detection, completion checks and separation plans."""

from __future__ import annotations

from pathlib import Path

import pytest

from l16a.application.separation import (
    build_separation_plan,
    local_stages,
    reality_audio_profiles,
    stage_complete,
    stage_marker_path,
    stage_outputs,
)
from l16a.domain.separation import ModelWork, SeparationPlan, Stage


def _touch(path: Path, content: bytes = b"data") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return path


def _profiles(project_dir: Path) -> None:
    _touch(
        project_dir / "360ra.toml",
        b'[[profiles]]\nname = "v1"\nprimary = ["1-2"]\n\n'
        b'[[profiles]]\nname = "v2"\nprimary = ["3-4"]\n',
    )


def test_local_stages_detects_sources_in_fixed_order(tmp_path: Path) -> None:
    """Studio, Atmos and 360RA are detected by their audiost file conventions."""
    _touch(tmp_path / "studio.flac")
    _touch(tmp_path / "dolby.m4a")
    _touch(tmp_path / "360ra.mp4")
    _touch(tmp_path / "notes.txt")
    _touch(tmp_path / "dolby_channel.wav")

    assert local_stages(tmp_path) == (Stage.STUDIO, Stage.ATMOS, Stage.REALITY_AUDIO)


def test_local_stages_accepts_all_supported_extensions(tmp_path: Path) -> None:
    """Each source kind recognizes its supported extensions."""
    for name in ("studio.m4a", "studio.wav", "studio.mp3", "studio.flac"):
        folder = tmp_path / name.replace(".", "_")
        folder.mkdir()
        _touch(folder / name)
        assert local_stages(folder) == (Stage.STUDIO,)
    for name in ("360ra.mp4", "360ra.m4a", "360ra.mhas"):
        folder = tmp_path / name.replace(".", "_")
        folder.mkdir()
        _touch(folder / name)
        assert local_stages(folder) == (Stage.REALITY_AUDIO,)
    empty = tmp_path / "empty"
    empty.mkdir()
    assert local_stages(empty) == ()


def test_reality_audio_profiles_reads_names_and_rejects_bad_configs(tmp_path: Path) -> None:
    """Profile names are read in order and malformed configs are rejected."""
    _profiles(tmp_path)
    assert reality_audio_profiles(tmp_path) == ("v1", "v2")

    missing = tmp_path / "missing"
    missing.mkdir()
    with pytest.raises(FileNotFoundError, match=r"360ra\.toml"):
        reality_audio_profiles(missing)

    bad = tmp_path / "bad"
    bad.mkdir()
    _touch(bad / "360ra.toml", b"not toml = [")
    with pytest.raises(ValueError, match="invalid 360RA profiles config"):
        reality_audio_profiles(bad)

    for content, message in [
        (b"other = []\n", "must define \\[\\[profiles\\]\\]"),
        (b"[[profiles]]\nprimary = ['1-2']\n", "without a name"),
        (b"[[profiles]]\nname = ''\n", "without a name"),
        (b"[[profiles]]\nname = 3\n", "without a name"),
        (b"[[profiles]]\nname = 'a'\n[[profiles]]\nname = 'a'\n", "repeats profile"),
        (b"profiles = 3\n", "must define \\[\\[profiles\\]\\]"),
    ]:
        folder = tmp_path / f"case-{hash(content)}"
        folder.mkdir()
        _touch(folder / "360ra.toml", content)
        with pytest.raises(ValueError, match=message):
            reality_audio_profiles(folder)


def _legacy_profile_outputs(project: str, model: str, profiles: tuple[str, ...]) -> dict[str, int]:
    suffix = f"{project}_{model}.wav"
    outputs: dict[str, int] = {}
    for profile in profiles:
        base = f"{model}/360ra/{profile}/postprocessed"
        outputs[f"{base}/all_variants_instrumental_mix_{suffix}"] = 10
        outputs[f"{base}/all_variants_vocals_mix_{suffix}"] = 10
    return outputs


def test_stage_outputs_match_the_audiost_layout() -> None:
    """Expected paths use the project and model in each final mix filename."""
    studio = stage_outputs("proj", "model", Stage.STUDIO)
    assert studio == (
        "model/studio/postprocessed/studio_instrumental_mix_proj_model.wav",
        "model/studio/postprocessed/studio_vocals_mix_proj_model.wav",
        "model/studio/postprocessed/minus_vocals_composed/studio_minus_all_vocals_proj_model.wav",
    )
    atmos = stage_outputs("proj", "model", Stage.ATMOS)
    assert atmos == (
        "model/atmos/postprocessed/all_variants_instrumental_mix_proj_model.wav",
        "model/atmos/postprocessed/all_variants_vocals_mix_proj_model.wav",
    )
    with pytest.raises(ValueError, match="stage marker"):
        stage_outputs("proj", "model", Stage.REALITY_AUDIO)

    marker = stage_marker_path("model", Stage.REALITY_AUDIO)
    assert marker == "model/360ra/pairs/stage_complete.json"


def test_stage_complete_requires_every_positive_size() -> None:
    """A stage is complete only when all expected final files are present and non-empty."""
    expected = stage_outputs("proj", "model", Stage.STUDIO)
    remote = dict.fromkeys(expected, 10)
    assert stage_complete(remote, "proj", "model", Stage.STUDIO) is True
    remote[expected[1]] = 0
    assert stage_complete(remote, "proj", "model", Stage.STUDIO) is False
    del remote[expected[1]]
    assert stage_complete(remote, "proj", "model", Stage.STUDIO) is False


def test_stage_complete_prefers_marker_and_falls_back_to_legacy_outputs() -> None:
    """New markers win; old outputs stay complete through the legacy layout."""
    marker = stage_marker_path("model", Stage.REALITY_AUDIO)
    assert stage_complete({marker: 10}, "proj", "model", Stage.REALITY_AUDIO) is True

    profiles = ("v1", "v2")
    legacy = _legacy_profile_outputs("proj", "model", profiles)
    assert stage_complete(legacy, "proj", "model", Stage.REALITY_AUDIO, profiles) is True

    del legacy[next(iter(legacy))]
    assert stage_complete(legacy, "proj", "model", Stage.REALITY_AUDIO, profiles) is False


def test_plan_runs_all_stages_when_remote_output_is_empty(tmp_path: Path) -> None:
    """Missing outputs schedule every local source for every selected model."""
    _touch(tmp_path / "studio.flac")
    _touch(tmp_path / "dolby.m4a")
    _touch(tmp_path / "360ra.mp4")
    _profiles(tmp_path)

    plan = build_separation_plan("proj", tmp_path, ("a", "b"), {})
    assert plan is not None

    assert plan == SeparationPlan(
        audiost_project="proj",
        models=(
            ModelWork("a", (Stage.STUDIO, Stage.ATMOS, Stage.REALITY_AUDIO)),
            ModelWork("b", (Stage.STUDIO, Stage.ATMOS, Stage.REALITY_AUDIO)),
        ),
    )
    assert plan.input_patterns == (
        "studio.*",
        "_studio_work/**",
        "dolby.*",
        "_atmos_work/**",
        "360ra.*",
        "_360ra_work/**",
    )


def test_plan_skips_complete_stages_and_models(tmp_path: Path) -> None:
    """Completed studio output is omitted while Atmos remains scheduled."""
    _touch(tmp_path / "studio.flac")
    _touch(tmp_path / "dolby.m4a")
    remote = dict.fromkeys(stage_outputs("proj", "a", Stage.STUDIO), 10)
    remote.update(dict.fromkeys(stage_outputs("proj", "a", Stage.ATMOS), 10))

    plan = build_separation_plan("proj", tmp_path, ("a",), remote)
    assert plan is None

    del remote[next(iter(stage_outputs("proj", "a", Stage.ATMOS)))]
    plan = build_separation_plan("proj", tmp_path, ("a",), remote)
    assert plan is not None
    assert plan == SeparationPlan("proj", (ModelWork("a", (Stage.ATMOS,)),))
    assert plan.input_patterns == ("dolby.*", "_atmos_work/**")


def test_plan_handles_360ra_markers_and_legacy_outputs(tmp_path: Path) -> None:
    """The 360RA stage is complete by marker or by the legacy profile layout."""
    _touch(tmp_path / "360ra.mp4")
    _profiles(tmp_path)
    marker = stage_marker_path("m", Stage.REALITY_AUDIO)
    remote = {marker: 10}

    assert build_separation_plan("proj", tmp_path, ("m",), remote) is None

    del remote[marker]
    plan = build_separation_plan("proj", tmp_path, ("m",), remote)
    assert plan is not None
    assert plan == SeparationPlan("proj", (ModelWork("m", (Stage.REALITY_AUDIO,)),))
    assert plan.input_patterns == ("360ra.*", "_360ra_work/**")

    remote.update(_legacy_profile_outputs("proj", "m", ("v1", "v2")))
    assert build_separation_plan("proj", tmp_path, ("m",), remote) is None


def test_plan_returns_none_for_project_without_sources(tmp_path: Path) -> None:
    """No local source means there is nothing to separate."""
    _touch(tmp_path / "dolby_channel.wav")
    assert build_separation_plan("proj", tmp_path, ("model",), {}) is None
