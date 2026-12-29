"""Tests for the YAML workspace manifest loader and writer."""

from pathlib import Path

import pytest
import yaml

from l16a.domain.thumbnail import ThumbnailLabel
from l16a.domain.workspace import Track, TrackSource, TrackSources, TrackVersion, Workspace
from l16a.infra.yaml_manifest import YamlManifestLoader, YamlManifestWriter

VALID = """\
name: Christmas Came Early
tracks:
  - number: 1
    title: Christmas Came Early
    artist: LISA
    album: Christmas Came Early
    year: 2026
    cover: cover.jpg
    versions:
      - label: DOLBY ATMOS MIX
        audio: mix.wav
      - label: VOCALS ONLY
        audio: vocals.wav
"""

SOURCED = """\
name: Christmas Came Early
tracks:
  - number: 1
    title: Christmas Came Early
    artist: LISA
    album: Christmas Came Early
    year: 2026
    cover: cover.jpg
    audiost_project: 01. LISA - Christmas Came Early
    sources:
      studio:
        provider: tidal
        id: 584791181
      atmos:
        provider: tidal
        id: "584792237"
      360ra:
        provider: amazon
        id: B0HTGSD8FG
"""


def _write(
    tmp_path: Path,
    text: str = VALID,
    names: tuple[str, ...] = ("cover.jpg", "mix.wav", "vocals.wav"),
) -> Path:
    for name in names:
        (tmp_path / name).write_bytes(b"")
    manifest = tmp_path / "workspace.yaml"
    manifest.write_text(text, encoding="utf-8")
    return manifest


def _track(  # noqa: PLR0913
    tmp_path: Path,
    *,
    number: int = 1,
    title: str = "Christmas Came Early",
    artist: str = "LISA",
    album: str = "Christmas Came Early",
    year: int = 2026,
    cover: Path | None = None,
    audiost_project: str | None = "01. LISA - Christmas Came Early",
    sources: TrackSources | None = None,
    versions: tuple[TrackVersion, ...] = (),
) -> Track:
    return Track(
        number=number,
        title=title,
        artist=artist,
        album=album,
        year=year,
        cover=cover if cover is not None else tmp_path / "cover.jpg",
        audiost_project=audiost_project,
        sources=sources if sources is not None else TrackSources(),
        versions=versions,
    )


def test_load_returns_the_workspace_with_paths_resolved_from_the_manifest_folder(
    tmp_path: Path,
) -> None:
    """Relative paths point at files next to the manifest."""
    workspace = YamlManifestLoader().load(_write(tmp_path))

    assert workspace.name == "Christmas Came Early"
    track = workspace.tracks[0]
    assert track.artist == "LISA"
    assert track.album == "Christmas Came Early"
    assert track.year == 2026
    assert track.cover == tmp_path / "cover.jpg"
    assert track.number == 1
    assert [version.label for version in track.versions] == [
        ThumbnailLabel.DOLBY_ATMOS_MIX,
        ThumbnailLabel.VOCALS_ONLY,
    ]
    assert track.versions[0].audio == tmp_path / "mix.wav"


def test_load_accepts_a_manifest_without_versions(tmp_path: Path) -> None:
    """Tracks can exist before any output version is chosen."""
    workspace = YamlManifestLoader().load(_write(tmp_path, SOURCED, names=("cover.jpg",)))

    track = workspace.tracks[0]
    assert track.versions == ()
    assert track.audiost_project == "01. LISA - Christmas Came Early"


def test_load_reads_audiost_project_and_sources_and_coerces_numeric_ids(tmp_path: Path) -> None:
    """All source roles load from YAML, including an unquoted id."""
    workspace = YamlManifestLoader().load(_write(tmp_path, SOURCED, names=("cover.jpg",)))

    track = workspace.tracks[0]
    assert track.sources.studio == TrackSource(provider="tidal", id="584791181")
    assert track.sources.atmos == TrackSource(provider="tidal", id="584792237")
    assert track.sources.sony_360ra == TrackSource(provider="amazon", id="B0HTGSD8FG")


def test_load_accepts_a_track_with_only_one_source(tmp_path: Path) -> None:
    """A missing Atmos and 360RA entry leaves the studio source alone."""
    text = SOURCED.replace(
        '      atmos:\n        provider: tidal\n        id: "584792237"\n',
        "",
    ).replace(
        "      360ra:\n        provider: amazon\n        id: B0HTGSD8FG\n",
        "",
    )
    workspace = YamlManifestLoader().load(_write(tmp_path, text, names=("cover.jpg",)))

    assert workspace.tracks[0].sources.studio is not None
    assert workspace.tracks[0].sources.atmos is None
    assert workspace.tracks[0].sources.sony_360ra is None


def test_load_accepts_an_empty_workspace_shell(tmp_path: Path) -> None:
    """A new workspace may start without tracks."""
    workspace = YamlManifestLoader().load(
        _write(tmp_path, "name: New workspace\ntracks: []\n", names=())
    )

    assert workspace.name == "New workspace"
    assert workspace.tracks == ()


def test_load_rejects_an_unknown_label(tmp_path: Path) -> None:
    """A label outside the vocabulary is a manifest error."""
    manifest = _write(tmp_path, VALID.replace("DOLBY ATMOS MIX", "DOLBY EXPLOSION"))

    with pytest.raises(ValueError, match="invalid workspace manifest"):
        YamlManifestLoader().load(manifest)


def test_load_rejects_an_unknown_key(tmp_path: Path) -> None:
    """A misspelled field is reported instead of silently ignored."""
    manifest = _write(
        tmp_path,
        VALID.replace("name: Christmas Came Early", "name: Christmas Came Early\npublisher: x"),
    )

    with pytest.raises(ValueError, match="invalid workspace manifest"):
        YamlManifestLoader().load(manifest)


def test_load_rejects_an_unknown_source_role(tmp_path: Path) -> None:
    """Only studio, atmos and 360ra are valid source roles."""
    text = SOURCED.replace("atmos:", "remix:")
    manifest = _write(tmp_path, text, names=("cover.jpg",))

    with pytest.raises(ValueError, match="invalid workspace manifest"):
        YamlManifestLoader().load(manifest)


def test_load_rejects_an_invalid_explicit_audiost_project(tmp_path: Path) -> None:
    """An explicit audiost project must be a safe folder name."""
    text = SOURCED.replace(
        "audiost_project: 01. LISA - Christmas Came Early", "audiost_project: bad:name"
    )
    manifest = _write(tmp_path, text, names=("cover.jpg",))

    with pytest.raises(ValueError, match="invalid workspace manifest"):
        YamlManifestLoader().load(manifest)


def test_load_reports_a_missing_audio_file(tmp_path: Path) -> None:
    """The manifest cannot point at audio that is not there."""
    manifest = _write(tmp_path)
    (tmp_path / "vocals.wav").unlink()

    with pytest.raises(ValueError, match="audio file not found"):
        YamlManifestLoader().load(manifest)


def test_load_reports_a_missing_track_cover(tmp_path: Path) -> None:
    """Each track resolves its own cover file."""
    manifest = _write(tmp_path)
    (tmp_path / "cover.jpg").unlink()

    with pytest.raises(ValueError, match="cover file not found"):
        YamlManifestLoader().load(manifest)


def _workspace(tmp_path: Path) -> Workspace:
    return Workspace(
        name="Christmas Came Early",
        tracks=(
            _track(
                tmp_path,
                sources=TrackSources(
                    studio=TrackSource(provider="tidal", id="584791181"),
                    atmos=TrackSource(provider="tidal", id="584792237"),
                    sony_360ra=TrackSource(provider="amazon", id="B0HTGSD8FG"),
                ),
                versions=(
                    TrackVersion(label=ThumbnailLabel.VOCALS_ONLY, audio=tmp_path / "vocals.wav"),
                ),
            ),
        ),
    )


def test_save_round_trips_the_workspace_with_relative_paths(tmp_path: Path) -> None:
    """A saved workspace loads back with the same metadata, sources and versions."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    (tmp_path / "vocals.wav").write_bytes(b"")
    (tmp_path / "workspace.yaml").write_text("", encoding="utf-8")
    workspace = _workspace(tmp_path)

    YamlManifestWriter().save(tmp_path / "workspace.yaml", workspace)
    loaded = YamlManifestLoader().load(tmp_path / "workspace.yaml")

    assert loaded == workspace


def test_save_writes_relative_paths_and_keeps_them_readable(tmp_path: Path) -> None:
    """Cover and audio paths stay relative in the written YAML."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    (tmp_path / "vocals.wav").write_bytes(b"")
    manifest = tmp_path / "workspace.yaml"
    workspace = _workspace(tmp_path)

    YamlManifestWriter().save(manifest, workspace)
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))

    assert data["tracks"][0]["cover"] == "cover.jpg"
    assert data["tracks"][0]["versions"][0]["audio"] == "vocals.wav"
    assert data["tracks"][0]["sources"]["studio"]["id"] == "584791181"


def test_save_uses_lf_line_endings(tmp_path: Path) -> None:
    """The manifest follows the project line-ending convention."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    (tmp_path / "vocals.wav").write_bytes(b"")
    manifest = tmp_path / "workspace.yaml"

    YamlManifestWriter().save(manifest, _workspace(tmp_path))
    raw = manifest.read_bytes()

    assert b"\r\n" not in raw
    assert raw.endswith(b"\n")


def test_save_omits_audiost_project_sources_and_versions_when_absent(tmp_path: Path) -> None:
    """Optional blocks do not appear in the written YAML."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    manifest = tmp_path / "workspace.yaml"
    workspace = Workspace(
        name="Christmas Came Early",
        tracks=(_track(tmp_path, audiost_project=None),),
    )

    YamlManifestWriter().save(manifest, workspace)
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))

    track = data["tracks"][0]
    assert "audiost_project" not in track
    assert "sources" not in track
    assert "versions" not in track
    assert track["cover"] == "cover.jpg"


def test_save_quotes_numeric_ids(tmp_path: Path) -> None:
    """A numeric-looking id is written as a string and loads back as one."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    manifest = tmp_path / "workspace.yaml"
    workspace = Workspace(
        name="Christmas Came Early",
        tracks=(
            _track(
                tmp_path,
                sources=TrackSources(studio=TrackSource(provider="tidal", id="584791181")),
            ),
        ),
    )

    YamlManifestWriter().save(manifest, workspace)
    text = manifest.read_text(encoding="utf-8")
    loaded = YamlManifestLoader().load(manifest)

    assert "'584791181'" in text or '"584791181"' in text
    assert loaded.tracks[0].sources.studio is not None
    assert loaded.tracks[0].sources.studio.id == "584791181"


def test_save_then_load_preserves_existing_versions_and_order(tmp_path: Path) -> None:
    """Labels and audio files survive a save and load cycle."""
    manifest = _write(tmp_path)
    workspace = YamlManifestLoader().load(manifest)

    YamlManifestWriter().save(manifest, workspace)
    reloaded = YamlManifestLoader().load(manifest)

    assert [version.label for version in reloaded.tracks[0].versions] == [
        ThumbnailLabel.DOLBY_ATMOS_MIX,
        ThumbnailLabel.VOCALS_ONLY,
    ]
    assert reloaded.tracks[0].versions[1].audio == tmp_path / "vocals.wav"


def test_save_keeps_portable_paths_when_the_manifest_path_is_relative(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A relative manifest path does not duplicate its folder prefix on save."""
    workspace_dir = tmp_path / "in" / "workspace"
    workspace_dir.mkdir(parents=True)
    (workspace_dir / "cover.jpg").write_bytes(b"")
    (workspace_dir / "mix.wav").write_bytes(b"")
    (workspace_dir / "vocals.wav").write_bytes(b"")
    manifest = workspace_dir / "workspace.yaml"
    manifest.write_text(VALID, encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    relative_manifest = Path("in") / "workspace" / "workspace.yaml"

    workspace = YamlManifestLoader().load(relative_manifest)
    assert workspace.tracks[0].cover.is_file()
    YamlManifestWriter().save(relative_manifest, workspace)

    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    assert data["tracks"][0]["cover"] == "cover.jpg"
    assert data["tracks"][0]["versions"][0]["audio"] == "mix.wav"
    assert data["tracks"][0]["versions"][1]["audio"] == "vocals.wav"


def test_save_uses_absolute_paths_for_files_outside_the_manifest_folder(tmp_path: Path) -> None:
    """Files outside the manifest folder keep an absolute path."""
    outside = tmp_path / "outside.jpg"
    outside.write_bytes(b"")
    folder = tmp_path / "workspace"
    folder.mkdir()
    manifest = folder / "workspace.yaml"
    workspace = Workspace(
        name="Christmas Came Early",
        tracks=(_track(tmp_path, cover=outside, audiost_project=None),),
    )

    YamlManifestWriter().save(manifest, workspace)
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))

    assert data["tracks"][0]["cover"] == str(outside)


def test_track_release_metadata_can_differ_per_track(tmp_path: Path) -> None:
    """Each track round-trips its own artist, album, year and cover."""
    first_cover = tmp_path / "cover-a.jpg"
    second_cover = tmp_path / "cover-b.jpg"
    first_cover.write_bytes(b"")
    second_cover.write_bytes(b"")
    manifest = tmp_path / "workspace.yaml"
    workspace = Workspace(
        name="Random list",
        tracks=(
            _track(
                tmp_path,
                number=1,
                title="One",
                artist="Artist A",
                album="Album A",
                year=2001,
                cover=first_cover,
                audiost_project="01. Artist A - One",
            ),
            _track(
                tmp_path,
                number=2,
                title="Two",
                artist="Artist B",
                album="Album B",
                year=2020,
                cover=second_cover,
                audiost_project="02. Artist B - Two",
            ),
        ),
    )

    YamlManifestWriter().save(manifest, workspace)
    loaded = YamlManifestLoader().load(manifest)

    assert [(track.artist, track.album, track.year) for track in loaded.tracks] == [
        ("Artist A", "Album A", 2001),
        ("Artist B", "Album B", 2020),
    ]
    assert loaded.tracks[0].cover == first_cover
    assert loaded.tracks[1].cover == second_cover
