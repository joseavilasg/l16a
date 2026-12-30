"""Tests for the YAML workspace manifest loader and writer."""

from pathlib import Path

import pytest

from l16a.domain.thumbnail import ThumbnailLabel
from l16a.domain.workspace import TrackSource
from l16a.infra.yaml_manifest import YamlManifestLoader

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
