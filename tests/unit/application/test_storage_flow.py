"""Tests for the prepare, push, separate and pull use cases."""

from collections.abc import Callable, Sequence
from pathlib import Path

import pytest

from l16a.application.ports.remote_storage import StatsCallback
from l16a.application.use_cases.prepare_sources import PrepareSources
from l16a.application.use_cases.pull_workspace import PullWorkspace
from l16a.application.use_cases.push_workspace import PushWorkspace
from l16a.application.use_cases.separate_workspace import SeparateWorkspace
from l16a.domain.separation import SONY360RA_PAIRS, ModelWork, Stage
from l16a.domain.workspace import Track, Workspace


class FakePreparer:
    def __init__(self, create_work: bool = True) -> None:
        self.create_work = create_work
        self.calls: list[tuple[str, str, bool]] = []
        self.input_dir: Path | None = None

    def prepare_dolby(
        self,
        project: str,
        *,
        force: bool = False,
        on_output: Callable[[str], None] | None = None,
    ) -> None:
        _ = on_output
        self.calls.append(("dolby", project, force))
        assert self.input_dir is not None
        if self.create_work:
            work = self.input_dir / project / "_atmos_work"
            work.mkdir(parents=True, exist_ok=True)
            (work / "dolby_channel.wav").write_bytes(b"channels")

    def prepare_360ra(
        self, project: str, *, on_output: Callable[[str], None] | None = None
    ) -> None:
        _ = on_output
        self.calls.append(("360ra", project, False))
        assert self.input_dir is not None
        if not self.create_work:
            return
        work = self.input_dir / project / "_360ra_work"
        work.mkdir(parents=True, exist_ok=True)
        names = ["360ra_channels.wav", "360ra_stereo.wav"]
        names.extend(f"360ra_pair_{pair}.wav" for pair in SONY360RA_PAIRS)
        for name in names:
            (work / name).write_bytes(b"channels")


class FakeProfiles:
    def __init__(self, names: tuple[str, ...] = ("v1",)) -> None:
        self.names = names
        self.materialized: list[str] = []

    def materialize(self, audiost_project: str) -> tuple[Path, ...]:
        self.materialized.append(audiost_project)
        return ()

    def active_names(self, audiost_project: str, source: str) -> tuple[str, ...]:
        _ = audiost_project, source
        return self.names


class FakeStorage:
    def __init__(self) -> None:
        self.remote: dict[str, dict[str, int]] = {}
        self.pushed: list[tuple[Path, str]] = []
        self.pulled: list[tuple[str, Path, tuple[str, ...]]] = []

    def list_files(self, remote: str) -> dict[str, int]:
        return dict(self.remote.get(remote, {}))

    def copy_to_remote(
        self,
        local: Path,
        remote: str,
        on_stats: StatsCallback | None = None,
    ) -> None:
        _ = on_stats
        self.pushed.append((local, remote))
        files = {
            path.relative_to(local).as_posix(): path.stat().st_size
            for path in local.rglob("*")
            if path.is_file()
        }
        self.remote[remote] = files

    def copy_from_remote(
        self,
        remote: str,
        local: Path,
        include: Sequence[str] = (),
        on_stats: StatsCallback | None = None,
    ) -> None:
        _ = on_stats
        self.pulled.append((remote, local, tuple(include)))


class FakeSeparator:
    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[ModelWork, ...], object]] = []

    def separate(
        self,
        project: str,
        models: Sequence[ModelWork],
        on_log: object = None,
    ) -> None:
        self.calls.append((project, tuple(models), on_log))


def _workspace(*tracks: Track) -> Workspace:
    return Workspace(name="Always Lalisa", tracks=tracks)


def _project_dir(input_dir: Path, project: str, with_dolby: bool = True) -> Path:
    folder = input_dir / project
    folder.mkdir(parents=True)
    if with_dolby:
        (folder / "dolby.m4a").write_bytes(b"d" * 10)
    (folder / "studio.m4a").write_bytes(b"s" * 20)
    return folder


def test_prepare_runs_only_projects_with_dolby_and_checks_work(tmp_path: Path) -> None:
    """Projects with dolby.m4a are prepared; the others are skipped."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        ),
        Track(
            number=2,
            title="Two",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="two",
        ),
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    _project_dir(input_dir, "two", with_dolby=False)
    preparer = FakePreparer()
    preparer.input_dir = input_dir

    result = PrepareSources(preparer, FakeProfiles(), input_dir).execute(workspace)

    assert preparer.calls == [("dolby", "one", False)]
    assert result.prepared == ("one",)
    assert result.skipped == ("two",)


def test_prepare_passes_force_and_selects_one_track(tmp_path: Path) -> None:
    """A track option limits the work and force reaches the preparer."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    preparer = FakePreparer()
    preparer.input_dir = input_dir

    PrepareSources(preparer, FakeProfiles(), input_dir).execute(workspace, 1, force=True)

    assert preparer.calls == [("dolby", "one", True)]


def test_prepare_runs_dolby_and_360ra_for_a_project_with_both(tmp_path: Path) -> None:
    """Both local preparations run for a project that carries both sources."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    folder = _project_dir(input_dir, "one")
    (folder / "360ra.mp4").write_bytes(b"a")
    (folder / "360ra.toml").write_text(
        "[[profiles]]\nname = 'v1'\nprimary = ['1-2']\n", encoding="utf-8"
    )
    preparer = FakePreparer()
    preparer.input_dir = input_dir
    profiles = FakeProfiles()

    result = PrepareSources(preparer, profiles, input_dir).execute(workspace)

    assert preparer.calls == [("dolby", "one", False), ("360ra", "one", False)]
    assert result.prepared == ("one",)
    assert profiles.materialized == ["one"]


def test_prepare_rejects_360ra_without_active_profiles(tmp_path: Path) -> None:
    """The 360RA preparation stops before audiost when the database has no profiles."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    folder = _project_dir(input_dir, "one", with_dolby=False)
    (folder / "360ra.mp4").write_bytes(b"a")
    preparer = FakePreparer()
    preparer.input_dir = input_dir

    with pytest.raises(ValueError, match="no 360RA profiles configured"):
        PrepareSources(preparer, FakeProfiles(names=()), input_dir).execute(workspace)

    assert preparer.calls == []


def test_prepare_requires_360ra_variant_artifacts(tmp_path: Path) -> None:
    """A missing profile variant is reported instead of continuing silently."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    folder = _project_dir(input_dir, "one", with_dolby=False)
    (folder / "360ra.mp4").write_bytes(b"a")
    (folder / "360ra.toml").write_text(
        "[[profiles]]\nname = 'v1'\nprimary = ['1-2']\n", encoding="utf-8"
    )
    preparer = FakePreparer(create_work=False)
    preparer.input_dir = input_dir

    with pytest.raises(RuntimeError, match="360ra_channels"):
        PrepareSources(preparer, FakeProfiles(), input_dir).execute(workspace)


def test_prepare_skips_projects_without_dolby_or_360ra(tmp_path: Path) -> None:
    """A studio-only project needs no local source preparation."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one", with_dolby=False)
    preparer = FakePreparer()
    preparer.input_dir = input_dir

    result = PrepareSources(preparer, FakeProfiles(), input_dir).execute(workspace)

    assert preparer.calls == []
    assert result.prepared == ()
    assert result.skipped == ("one",)


def test_prepare_requires_an_acquired_project(tmp_path: Path) -> None:
    """Preparing before acquire is a clear error."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    preparer = FakePreparer()

    with pytest.raises(FileNotFoundError, match="run l16a acquire first"):
        PrepareSources(preparer, FakeProfiles(), tmp_path / "input").execute(workspace)


def test_prepare_fails_when_audiost_writes_no_work_folder(tmp_path: Path) -> None:
    """A silent audiost failure is detected by checking dolby_channel.wav."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    preparer = FakePreparer(create_work=False)
    preparer.input_dir = input_dir

    with pytest.raises(RuntimeError, match="_atmos_work"):
        PrepareSources(preparer, FakeProfiles(), input_dir).execute(workspace)


def test_push_copies_the_complete_project_input(tmp_path: Path) -> None:
    """Push sends every file under the project folder, including _atmos_work."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    folder = _project_dir(input_dir, "one")
    work = folder / "_atmos_work"
    work.mkdir()
    (work / "dolby_channel.wav").write_bytes(b"c" * 5)
    storage = FakeStorage()
    profiles = FakeProfiles()
    stats: list[str] = []

    pushed = PushWorkspace(storage, profiles, input_dir, "teldrive:audiost").execute(
        workspace, on_stats=stats.append
    )

    assert pushed == ("one",)
    assert profiles.materialized == ["one"]
    assert storage.pushed == [(folder, "teldrive:audiost/input/one")]
    assert storage.remote["teldrive:audiost/input/one"] == {
        "dolby.m4a": 10,
        "studio.m4a": 20,
        "_atmos_work/dolby_channel.wav": 5,
    }


def test_push_requires_the_local_project(tmp_path: Path) -> None:
    """Pushing a project that was never acquired fails."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )

    with pytest.raises(FileNotFoundError):
        PushWorkspace(
            FakeStorage(), FakeProfiles(), tmp_path / "input", "teldrive:audiost"
        ).execute(workspace)


def test_separate_fails_when_project_is_not_pushed(tmp_path: Path) -> None:
    """Separate verifies remote input before creating any runtime."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    separator = FakeSeparator()
    use_case = SeparateWorkspace(
        FakeStorage(), separator, FakeProfiles(), input_dir, "teldrive:audiost", ("model",)
    )

    with pytest.raises(ValueError, match="run l16a push first"):
        use_case.execute(workspace)

    assert separator.calls == []


def test_separate_fails_when_remote_differs_from_local(tmp_path: Path) -> None:
    """A changed local source requires pushing again."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    storage = FakeStorage()
    storage.remote["teldrive:audiost/input/one"] = {"dolby.m4a": 10, "studio.m4a": 1}
    separator = FakeSeparator()

    with pytest.raises(ValueError, match="run l16a push again"):
        SeparateWorkspace(
            storage, separator, FakeProfiles(), input_dir, "teldrive:audiost", ("model",)
        ).execute(workspace)

    assert separator.calls == []


def test_separate_runs_model_list_after_verifying_every_project(tmp_path: Path) -> None:
    """All selected projects are verified before the first runtime is created."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        ),
        Track(
            number=2,
            title="Two",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="two",
        ),
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    _project_dir(input_dir, "two")
    storage = FakeStorage()
    storage.remote["teldrive:audiost/input/one"] = {"dolby.m4a": 10, "studio.m4a": 20}
    separator = FakeSeparator()
    logs: list[str] = []

    with pytest.raises(ValueError, match="project 'two' is not pushed"):
        SeparateWorkspace(
            storage, separator, FakeProfiles(), input_dir, "teldrive:audiost", ("model",)
        ).execute(workspace, on_log=logs.append)

    assert separator.calls == []

    storage.remote["teldrive:audiost/input/two"] = {"dolby.m4a": 10, "studio.m4a": 20}
    projects = SeparateWorkspace(
        storage, separator, FakeProfiles(), input_dir, "teldrive:audiost", ("model",)
    ).execute(workspace, models=("a", "b"), on_log=logs.append)

    assert projects == ("one", "two")
    assert [
        (project, tuple(work.model for work in models)) for project, models, _ in separator.calls
    ] == [
        ("one", ("a", "b")),
        ("two", ("a", "b")),
    ]
    assert "[l16a] plan one: a [studio, atmos], b [studio, atmos]\n" in logs


def test_separate_uses_default_models_and_rejects_empty_list(tmp_path: Path) -> None:
    """The configured models are the default and an empty list is rejected."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    storage = FakeStorage()
    storage.remote["teldrive:audiost/input/one"] = {"dolby.m4a": 10, "studio.m4a": 20}
    separator = FakeSeparator()
    use_case = SeparateWorkspace(
        storage, separator, FakeProfiles(), input_dir, "teldrive:audiost", ("default-model",)
    )

    use_case.execute(workspace)
    work = separator.calls[0][1][0]
    assert work.model == "default-model"

    with pytest.raises(ValueError, match="no models selected"):
        use_case.execute(workspace, models=())


def test_pull_copies_remote_output_and_counts_filtered_files(tmp_path: Path) -> None:
    """Pull downloads the model folder or everything under the project."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    storage = FakeStorage()
    storage.remote["teldrive:audiost/output/one"] = {
        "ModelA/a.wav": 1,
        "ModelB/b.wav": 2,
    }
    output_dir = tmp_path / "output"
    use_case = PullWorkspace(storage, output_dir, "teldrive:audiost")

    result = use_case.execute(workspace, model="ModelA")

    assert result.audiost_projects == ("one",)
    assert result.files == 1
    assert storage.pulled == [("teldrive:audiost/output/one", output_dir / "one", ("ModelA/**",))]


def test_pull_without_model_downloads_every_file(tmp_path: Path) -> None:
    """Without a model filter the include list is empty."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    storage = FakeStorage()
    storage.remote["teldrive:audiost/output/one"] = {"ModelA/a.wav": 1, "ModelB/b.wav": 2}

    result = PullWorkspace(storage, tmp_path / "output", "teldrive:audiost").execute(workspace)

    assert result.files == 2
    assert storage.pulled[0][2] == ()


def test_pull_requires_remote_output_and_known_model(tmp_path: Path) -> None:
    """Missing outputs and unknown models produce different errors."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    storage = FakeStorage()
    use_case = PullWorkspace(storage, tmp_path / "output", "teldrive:audiost")

    with pytest.raises(FileNotFoundError, match="run l16a separate first"):
        use_case.execute(workspace)

    storage.remote["teldrive:audiost/output/one"] = {"ModelA/a.wav": 1}
    with pytest.raises(ValueError, match="not found"):
        use_case.execute(workspace, model="ModelZ")


def test_separate_skips_a_project_whose_outputs_are_complete(tmp_path: Path) -> None:
    """Complete remote outputs skip the runtime entirely."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    storage = FakeStorage()
    storage.remote["teldrive:audiost/input/one"] = {"dolby.m4a": 10, "studio.m4a": 20}
    storage.remote["teldrive:audiost/output/one"] = {
        "model/studio/postprocessed/studio_instrumental_mix_one_model.wav": 1,
        "model/studio/postprocessed/studio_vocals_mix_one_model.wav": 1,
        "model/studio/postprocessed/minus_vocals_composed/studio_minus_all_vocals_one_model.wav": 1,
        "model/atmos/postprocessed/all_variants_instrumental_mix_one_model.wav": 1,
        "model/atmos/postprocessed/all_variants_vocals_mix_one_model.wav": 1,
    }
    separator = FakeSeparator()
    logs: list[str] = []

    projects = SeparateWorkspace(
        storage, separator, FakeProfiles(), input_dir, "teldrive:audiost", ("model",)
    ).execute(workspace, on_log=logs.append)

    assert projects == ()
    assert separator.calls == []
    assert any("outputs complete; skipping" in line for line in logs)


def test_separate_plans_only_missing_stages(tmp_path: Path) -> None:
    """When studio is complete, only the Atmos stage and its inputs are scheduled."""
    workspace = _workspace(
        Track(
            number=1,
            title="One",
            artist="LISA",
            album="Always Lalisa",
            year=2026,
            cover=Path("cover.jpg"),
            audiost_project="one",
        )
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    storage = FakeStorage()
    storage.remote["teldrive:audiost/input/one"] = {"dolby.m4a": 10, "studio.m4a": 20}
    storage.remote["teldrive:audiost/output/one"] = {
        "model/studio/postprocessed/studio_instrumental_mix_one_model.wav": 1,
        "model/studio/postprocessed/studio_vocals_mix_one_model.wav": 1,
        "model/studio/postprocessed/minus_vocals_composed/studio_minus_all_vocals_one_model.wav": 1,
    }
    separator = FakeSeparator()

    projects = SeparateWorkspace(
        storage, separator, FakeProfiles(), input_dir, "teldrive:audiost", ("model",)
    ).execute(workspace)

    assert projects == ("one",)
    plan = separator.calls[0][1]
    assert len(plan) == 1
    assert plan[0] == ModelWork("model", (Stage.ATMOS,))
    assert plan[0].input_patterns == ("dolby.*", "_atmos_work/**")
