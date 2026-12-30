"""Tests for the generic profile store, service and 360RA file adapters."""

from __future__ import annotations

import tomllib
from pathlib import Path

import pytest

from l16a.application.profiles import ProfilesService
from l16a.domain.profile import Profile, ProfileRevisionAction
from l16a.domain.sony360ra import Sony360RAProfileLayout
from l16a.infra.database import create_session_factory
from l16a.infra.profiles import SqlAlchemyProfilesRepository
from l16a.infra.sony360ra_profiles import (
    Sony360RAProfileImporter,
    Sony360RAProfileMaterializer,
)


def _paths(tmp_path: Path) -> tuple[Path, Path]:
    input_root = tmp_path / "input"
    project_dir = input_root / "project"
    project_dir.mkdir(parents=True)
    return input_root, project_dir


def _store(tmp_path: Path) -> tuple[SqlAlchemyProfilesRepository, Path, Path]:
    input_root, project_dir = _paths(tmp_path)
    store = SqlAlchemyProfilesRepository(
        create_session_factory(tmp_path / "l16a.db"),
        input_root,
    )
    return store, input_root, project_dir


def _profile(name: str, primary: tuple[str, ...], units: tuple[str, ...]) -> Profile:
    primary_set = set(primary)
    return Profile(
        name=name,
        primary=tuple(pair for pair in units if pair in primary_set),
        rest=tuple(pair for pair in units if pair not in primary_set),
    )


def _toml_names(project_dir: Path) -> list[str]:
    data = tomllib.loads((project_dir / "360ra.toml").read_text(encoding="utf-8"))
    profiles = data["profiles"]
    return [str(item["name"]) for item in profiles]


def test_store_keeps_sources_independent_and_records_history(tmp_path: Path) -> None:
    """Profiles are isolated per source and every mutation appends a revision."""
    store, _input_root, _project_dir = _store(tmp_path)
    layout = Sony360RAProfileLayout()
    created = store.create("project", "360ra", layout.build("shared", ["7-8"]))
    other = store.create("project", "atmos", layout.build("shared", ["1-2"]))
    assert store.list_active("project", "360ra")[0].name == created.name
    assert store.list_active("project", "atmos")[0].id == other.id

    with pytest.raises(ValueError, match="active profile already exists"):
        store.create("project", "360ra", layout.build("shared", ["1-2"]))

    updated = store.update("project", "360ra", created.id, layout.build("fewer", ["1-2"]))
    assert updated.name == "fewer"
    with pytest.raises(LookupError, match="profile not found"):
        store.update("project", "atmos", created.id, layout.build("x", ["1-2"]))
    with pytest.raises(LookupError, match="profile not found"):
        store.delete("project", "atmos", 999)

    deleted = store.delete("project", "360ra", created.id)
    assert deleted.deleted_at is not None
    assert store.list_active("project", "360ra") == ()
    assert [entry.id for entry in store.list_archived("project", "360ra")] == [created.id]
    restored = store.restore("project", "360ra", created.id)
    assert restored.deleted_at is None
    assert store.restore("project", "360ra", created.id).deleted_at is None

    actions = [item.action for item in store.history("project", "360ra", created.id)]
    assert actions == [
        ProfileRevisionAction.CREATE,
        ProfileRevisionAction.UPDATE,
        ProfileRevisionAction.DELETE,
        ProfileRevisionAction.RESTORE,
    ]
    with pytest.raises(LookupError, match="profile not found"):
        store.history("project", "atmos", created.id)
    with pytest.raises(ValueError, match="invalid audiost project name"):
        store.list_active("../escape", "360ra")
    with pytest.raises(ValueError, match="profile source cannot be blank"):
        store.list_active("project", " ")


def test_store_requires_existing_project_for_mutations(tmp_path: Path) -> None:
    """Creating, updating or restoring validates the project folder."""
    store, _input_root, _project_dir = _store(tmp_path)
    layout = Sony360RAProfileLayout()
    with pytest.raises(FileNotFoundError, match="audiost project not found"):
        store.create("missing", "360ra", layout.build("p", []))
    with pytest.raises(ValueError, match="invalid audiost project name"):
        store.create("missing/child", "360ra", layout.build("p", []))
    assert store.has_profiles("project", "360ra") is False


def test_service_validates_materializes_and_removes_the_last_toml(tmp_path: Path) -> None:
    """The service writes 360ra.toml after mutations and removes it when empty."""
    store, input_root, project_dir = _store(tmp_path)
    layout = Sony360RAProfileLayout()
    service = ProfilesService(
        store,
        {"360ra": layout},
        {"360ra": Sony360RAProfileMaterializer(input_root)},
    )
    assert service.sources() == ("360ra",)
    assert service.layout("360ra").units == layout.units
    with pytest.raises(LookupError, match="unsupported profile source"):
        service.layout("atmos")

    created = service.create("project", "360ra", "more_vocals", ["7-8", "11-12"])
    assert _toml_names(project_dir) == ["more_vocals"]
    assert service.active_names("project", "360ra") == ("more_vocals",)
    assert service.list_archived("project", "360ra") == ()
    assert service.history("project", "360ra", created.id)[0].action is ProfileRevisionAction.CREATE

    service.update("project", "360ra", created.id, "fewer_vocals", ["1-2"])
    assert _toml_names(project_dir) == ["fewer_vocals"]
    with pytest.raises(ValueError, match="invalid 360RA pair"):
        service.create("project", "360ra", "bad", ["99-100"])

    service.delete("project", "360ra", created.id)
    assert not (project_dir / "360ra.toml").exists()
    assert service.materialize("project") == ()
    service.restore("project", "360ra", created.id)
    assert _toml_names(project_dir) == ["fewer_vocals"]
    assert service.materialize("project") == (project_dir / "360ra.toml",)
    assert service.list_active("project", "360ra")[0].name == "fewer_vocals"


def test_legacy_toml_import_is_idempotent_and_materializes(tmp_path: Path) -> None:
    """Legacy 360RA TOML files are imported once and regenerated for audiost."""
    store, input_root, project_dir = _store(tmp_path)
    layout = Sony360RAProfileLayout()
    (project_dir / "360ra.toml").write_text(
        '[[profiles]]\nname = "v1"\nprimary = ["1-2"]\n\n'
        '[[profiles]]\nname = "v2"\nprimary = ["3-4"]\n',
        encoding="utf-8",
    )
    importer = Sony360RAProfileImporter(store, layout, input_root)
    assert importer.import_legacy() == 2
    assert importer.import_legacy() == 0
    assert [entry.name for entry in store.list_active("project", "360ra")] == ["v1", "v2"]
    first = store.list_active("project", "360ra")[0]
    assert [item.action for item in store.history("project", "360ra", first.id)] == [
        ProfileRevisionAction.CREATE
    ]

    materializer = Sony360RAProfileMaterializer(input_root)
    materializer.materialize(
        "project", [entry.profile for entry in store.list_active("project", "360ra")]
    )
    assert _toml_names(project_dir) == ["v1", "v2"]
    with pytest.raises(ValueError, match="invalid audiost project name"):
        materializer.materialize("../escape", [])
    with pytest.raises(FileNotFoundError, match="audiost project not found"):
        materializer.materialize("missing", [])


def test_legacy_import_skips_invalid_configs(tmp_path: Path) -> None:
    """Malformed legacy configs do not abort the import or create profiles."""
    store, input_root, project_dir = _store(tmp_path)
    layout = Sony360RAProfileLayout()
    (project_dir / "360ra.toml").write_text("not toml = [", encoding="utf-8")
    assert Sony360RAProfileImporter(store, layout, input_root).import_legacy() == 0
    assert store.list_active("project", "360ra") == ()
    (project_dir / "360ra.toml").write_text(
        '[[profiles]]\nname = "v1"\nprimary = ["99-100"]\n',
        encoding="utf-8",
    )
    assert Sony360RAProfileImporter(store, layout, input_root).import_legacy() == 0
    assert store.list_active("project", "360ra") == ()


def test_profile_layout_builds_and_validates_partitions() -> None:
    """The 360RA layout computes rest and rejects unknown or duplicate pairs."""
    layout = Sony360RAProfileLayout()
    profile = layout.build("p", ["7-8", "11-12"])
    assert profile.primary == ("7-8", "11-12")
    assert len(profile.rest) == 10
    assert layout.validate(_profile("p", ("7-8",), layout.units)) == layout.build("p", ["7-8"])
    with pytest.raises(ValueError, match="invalid 360RA pair"):
        layout.validate(Profile(name="p", primary=("99-100",), rest=()))
    with pytest.raises(ValueError, match="must partition every 360RA pair"):
        layout.validate(Profile(name="p", primary=("7-8",), rest=("1-2",)))
