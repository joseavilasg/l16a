"""Tests for the prepare, push, separate and pull use cases."""

from collections.abc import Sequence
from pathlib import Path

import pytest

from l16a.application.ports.remote_storage import StatsCallback
from l16a.application.use_cases.prepare_dolby import PrepareDolby
from l16a.application.use_cases.pull_album import PullAlbum
from l16a.application.use_cases.push_album import PushAlbum
from l16a.application.use_cases.separate_album import SeparateAlbum
from l16a.domain.album import Album, Track


class FakePreparer:
    def __init__(self, create_work: bool = True) -> None:
        self.create_work = create_work
        self.calls: list[tuple[str, bool]] = []
        self.input_dir: Path | None = None

    def prepare(self, project: str, *, force: bool = False) -> None:
        self.calls.append((project, force))
        assert self.input_dir is not None
        if self.create_work:
            work = self.input_dir / project / "_atmos_work"
            work.mkdir(parents=True, exist_ok=True)
            (work / "dolby_channel.wav").write_bytes(b"channels")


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
        self.calls: list[tuple[str, tuple[str, ...], object]] = []

    def separate(
        self,
        project: str,
        models: Sequence[str],
        on_log: object = None,
    ) -> None:
        self.calls.append((project, tuple(models), on_log))


def _album(*tracks: Track) -> Album:
    return Album(
        artist="LISA",
        title="Always Lalisa",
        year=2026,
        cover=Path("cover.jpg"),
        tracks=tracks,
    )


def _project_dir(input_dir: Path, project: str, with_dolby: bool = True) -> Path:
    folder = input_dir / project
    folder.mkdir(parents=True)
    if with_dolby:
        (folder / "dolby.m4a").write_bytes(b"d" * 10)
    (folder / "studio.m4a").write_bytes(b"s" * 20)
    return folder


def test_prepare_runs_only_projects_with_dolby_and_checks_work(tmp_path: Path) -> None:
    """Projects with dolby.m4a are prepared; the others are skipped."""
    album = _album(
        Track(number=1, title="One", project="one"),
        Track(number=2, title="Two", project="two"),
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    _project_dir(input_dir, "two", with_dolby=False)
    preparer = FakePreparer()
    preparer.input_dir = input_dir

    result = PrepareDolby(preparer, input_dir).execute(album)

    assert preparer.calls == [("one", False)]
    assert result.prepared == ("one",)
    assert result.skipped == ("two",)


def test_prepare_passes_force_and_selects_one_track(tmp_path: Path) -> None:
    """A track option limits the work and force reaches the preparer."""
    album = _album(Track(number=1, title="One", project="one"))
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    preparer = FakePreparer()
    preparer.input_dir = input_dir

    PrepareDolby(preparer, input_dir).execute(album, 1, force=True)

    assert preparer.calls == [("one", True)]


def test_prepare_requires_an_acquired_project(tmp_path: Path) -> None:
    """Preparing before acquire is a clear error."""
    album = _album(Track(number=1, title="One", project="one"))
    preparer = FakePreparer()

    with pytest.raises(FileNotFoundError, match="run l16a acquire first"):
        PrepareDolby(preparer, tmp_path / "input").execute(album)


def test_prepare_fails_when_audiost_writes_no_work_folder(tmp_path: Path) -> None:
    """A silent audiost failure is detected by checking dolby_channel.wav."""
    album = _album(Track(number=1, title="One", project="one"))
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    preparer = FakePreparer(create_work=False)
    preparer.input_dir = input_dir

    with pytest.raises(RuntimeError, match="_atmos_work"):
        PrepareDolby(preparer, input_dir).execute(album)


def test_push_copies_the_complete_project_input(tmp_path: Path) -> None:
    """Push sends every file under the project folder, including _atmos_work."""
    album = _album(Track(number=1, title="One", project="one"))
    input_dir = tmp_path / "input"
    folder = _project_dir(input_dir, "one")
    work = folder / "_atmos_work"
    work.mkdir()
    (work / "dolby_channel.wav").write_bytes(b"c" * 5)
    storage = FakeStorage()
    stats: list[str] = []

    pushed = PushAlbum(storage, input_dir, "teldrive:audiost").execute(album, on_stats=stats.append)

    assert pushed == ("one",)
    assert storage.pushed == [(folder, "teldrive:audiost/input/one")]
    assert storage.remote["teldrive:audiost/input/one"] == {
        "dolby.m4a": 10,
        "studio.m4a": 20,
        "_atmos_work/dolby_channel.wav": 5,
    }


def test_push_requires_the_local_project(tmp_path: Path) -> None:
    """Pushing a project that was never acquired fails."""
    album = _album(Track(number=1, title="One", project="one"))

    with pytest.raises(FileNotFoundError):
        PushAlbum(FakeStorage(), tmp_path / "input", "teldrive:audiost").execute(album)


def test_separate_fails_when_project_is_not_pushed(tmp_path: Path) -> None:
    """Separate verifies remote input before creating any runtime."""
    album = _album(Track(number=1, title="One", project="one"))
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    separator = FakeSeparator()
    use_case = SeparateAlbum(FakeStorage(), separator, input_dir, "teldrive:audiost", ("model",))

    with pytest.raises(ValueError, match="run l16a push first"):
        use_case.execute(album)

    assert separator.calls == []


def test_separate_fails_when_remote_differs_from_local(tmp_path: Path) -> None:
    """A changed local source requires pushing again."""
    album = _album(Track(number=1, title="One", project="one"))
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    storage = FakeStorage()
    storage.remote["teldrive:audiost/input/one"] = {"dolby.m4a": 10, "studio.m4a": 1}
    separator = FakeSeparator()

    with pytest.raises(ValueError, match="run l16a push again"):
        SeparateAlbum(storage, separator, input_dir, "teldrive:audiost", ("model",)).execute(album)

    assert separator.calls == []


def test_separate_runs_model_list_after_verifying_every_project(tmp_path: Path) -> None:
    """All selected projects are verified before the first runtime is created."""
    album = _album(
        Track(number=1, title="One", project="one"),
        Track(number=2, title="Two", project="two"),
    )
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    _project_dir(input_dir, "two")
    storage = FakeStorage()
    storage.remote["teldrive:audiost/input/one"] = {"dolby.m4a": 10, "studio.m4a": 20}
    separator = FakeSeparator()
    logs: list[str] = []

    with pytest.raises(ValueError, match="project 'two' is not pushed"):
        SeparateAlbum(storage, separator, input_dir, "teldrive:audiost", ("model",)).execute(
            album, on_log=logs.append
        )

    assert separator.calls == []

    storage.remote["teldrive:audiost/input/two"] = {"dolby.m4a": 10, "studio.m4a": 20}
    projects = SeparateAlbum(storage, separator, input_dir, "teldrive:audiost", ("model",)).execute(
        album, models=("a", "b"), on_log=logs.append
    )

    assert projects == ("one", "two")
    assert [(project, models) for project, models, _ in separator.calls] == [
        ("one", ("a", "b")),
        ("two", ("a", "b")),
    ]


def test_separate_uses_default_models_and_rejects_empty_list(tmp_path: Path) -> None:
    """The configured models are the default and an empty list is rejected."""
    album = _album(Track(number=1, title="One", project="one"))
    input_dir = tmp_path / "input"
    _project_dir(input_dir, "one")
    storage = FakeStorage()
    storage.remote["teldrive:audiost/input/one"] = {"dolby.m4a": 10, "studio.m4a": 20}
    separator = FakeSeparator()
    use_case = SeparateAlbum(storage, separator, input_dir, "teldrive:audiost", ("default-model",))

    use_case.execute(album)
    assert separator.calls[0][1] == ("default-model",)

    with pytest.raises(ValueError, match="no models selected"):
        use_case.execute(album, models=())


def test_pull_copies_remote_output_and_counts_filtered_files(tmp_path: Path) -> None:
    """Pull downloads the model folder or everything under the project."""
    album = _album(Track(number=1, title="One", project="one"))
    storage = FakeStorage()
    storage.remote["teldrive:audiost/output/one"] = {
        "ModelA/a.wav": 1,
        "ModelB/b.wav": 2,
    }
    output_dir = tmp_path / "output"
    use_case = PullAlbum(storage, output_dir, "teldrive:audiost")

    result = use_case.execute(album, model="ModelA")

    assert result.projects == ("one",)
    assert result.files == 1
    assert storage.pulled == [("teldrive:audiost/output/one", output_dir / "one", ("ModelA/**",))]


def test_pull_without_model_downloads_every_file(tmp_path: Path) -> None:
    """Without a model filter the include list is empty."""
    album = _album(Track(number=1, title="One", project="one"))
    storage = FakeStorage()
    storage.remote["teldrive:audiost/output/one"] = {"ModelA/a.wav": 1, "ModelB/b.wav": 2}

    result = PullAlbum(storage, tmp_path / "output", "teldrive:audiost").execute(album)

    assert result.files == 2
    assert storage.pulled[0][2] == ()


def test_pull_requires_remote_output_and_known_model(tmp_path: Path) -> None:
    """Missing outputs and unknown models produce different errors."""
    album = _album(Track(number=1, title="One", project="one"))
    storage = FakeStorage()
    use_case = PullAlbum(storage, tmp_path / "output", "teldrive:audiost")

    with pytest.raises(FileNotFoundError, match="run l16a separate first"):
        use_case.execute(album)

    storage.remote["teldrive:audiost/output/one"] = {"ModelA/a.wav": 1}
    with pytest.raises(ValueError, match="not found"):
        use_case.execute(album, model="ModelZ")
