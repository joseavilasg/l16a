"""Tests for the YAML album manifest loader and writer."""

from pathlib import Path

import pytest
import yaml

from l16a.domain.album import Album, Track, TrackSource, TrackSources, TrackVersion
from l16a.domain.thumbnail import ThumbnailLabel
from l16a.infra.yaml_manifest import YamlManifestLoader, YamlManifestWriter

VALID = """\
artist: LISA
album: Christmas Came Early
year: 2026
cover: cover.jpg

tracks:
  - number: 1
    title: Christmas Came Early
    versions:
      - label: DOLBY ATMOS MIX
        audio: mix.wav
      - label: VOCALS ONLY
        audio: vocals.wav
"""

SOURCED = """\
artist: LISA
album: Christmas Came Early
year: 2026
cover: cover.jpg

tracks:
  - number: 1
    title: Christmas Came Early
    project: 01. LISA - Christmas Came Early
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
    manifest = tmp_path / "album.yaml"
    manifest.write_text(text, encoding="utf-8")
    return manifest


def test_load_returns_the_album_with_paths_resolved_from_the_manifest_folder(
    tmp_path: Path,
) -> None:
    """Relative paths point at files next to the manifest."""
    album = YamlManifestLoader().load(_write(tmp_path))

    assert album.artist == "LISA"
    assert album.title == "Christmas Came Early"
    assert album.year == 2026
    assert album.cover == tmp_path / "cover.jpg"
    track = album.tracks[0]
    assert track.number == 1
    assert [version.label for version in track.versions] == [
        ThumbnailLabel.DOLBY_ATMOS_MIX,
        ThumbnailLabel.VOCALS_ONLY,
    ]
    assert track.versions[0].audio == tmp_path / "mix.wav"


def test_load_accepts_a_manifest_without_versions(tmp_path: Path) -> None:
    """Tracks can exist before any output version is chosen."""
    album = YamlManifestLoader().load(_write(tmp_path, SOURCED, names=("cover.jpg",)))

    track = album.tracks[0]
    assert track.versions == ()
    assert track.project == "01. LISA - Christmas Came Early"


def test_load_reads_project_and_sources_and_coerces_numeric_ids(tmp_path: Path) -> None:
    """All source roles load from YAML, including an unquoted id."""
    album = YamlManifestLoader().load(_write(tmp_path, SOURCED, names=("cover.jpg",)))

    track = album.tracks[0]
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
    album = YamlManifestLoader().load(_write(tmp_path, text, names=("cover.jpg",)))

    assert album.tracks[0].sources.studio is not None
    assert album.tracks[0].sources.atmos is None
    assert album.tracks[0].sources.sony_360ra is None


def test_load_rejects_an_unknown_label(tmp_path: Path) -> None:
    """A label outside the vocabulary is a manifest error."""
    manifest = _write(tmp_path, VALID.replace("DOLBY ATMOS MIX", "DOLBY EXPLOSION"))

    with pytest.raises(ValueError, match="invalid album manifest"):
        YamlManifestLoader().load(manifest)


def test_load_rejects_an_unknown_key(tmp_path: Path) -> None:
    """A misspelled field is reported instead of silently ignored."""
    manifest = _write(tmp_path, VALID.replace("artist: LISA", "artist: LISA\npublisher: x"))

    with pytest.raises(ValueError, match="invalid album manifest"):
        YamlManifestLoader().load(manifest)


def test_load_rejects_an_unknown_source_role(tmp_path: Path) -> None:
    """Only studio and atmos are valid source roles."""
    text = SOURCED.replace("atmos:", "remix:")
    manifest = _write(tmp_path, text, names=("cover.jpg",))

    with pytest.raises(ValueError, match="invalid album manifest"):
        YamlManifestLoader().load(manifest)


def test_load_rejects_an_invalid_explicit_project(tmp_path: Path) -> None:
    """An explicit project must be a safe folder name."""
    text = SOURCED.replace("project: 01. LISA - Christmas Came Early", "project: bad:name")
    manifest = _write(tmp_path, text, names=("cover.jpg",))

    with pytest.raises(ValueError, match="invalid album manifest"):
        YamlManifestLoader().load(manifest)


def test_load_reports_a_missing_audio_file(tmp_path: Path) -> None:
    """The manifest cannot point at audio that is not there."""
    manifest = _write(tmp_path)
    (tmp_path / "vocals.wav").unlink()

    with pytest.raises(ValueError, match="audio file not found"):
        YamlManifestLoader().load(manifest)


def _album(tmp_path: Path) -> Album:
    return Album(
        artist="LISA",
        title="Christmas Came Early",
        year=2026,
        cover=tmp_path / "cover.jpg",
        tracks=(
            Track(
                number=1,
                title="Christmas Came Early",
                project="01. LISA - Christmas Came Early",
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


def test_save_round_trips_the_album_with_relative_paths(tmp_path: Path) -> None:
    """A saved album loads back with the same metadata, sources and versions."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    (tmp_path / "vocals.wav").write_bytes(b"")
    (tmp_path / "album.yaml").write_text("", encoding="utf-8")
    album = _album(tmp_path)

    YamlManifestWriter().save(tmp_path / "album.yaml", album)
    loaded = YamlManifestLoader().load(tmp_path / "album.yaml")

    assert loaded == album


def test_save_writes_relative_paths_and_keeps_them_readable(tmp_path: Path) -> None:
    """Cover and audio paths stay relative in the written YAML."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    (tmp_path / "vocals.wav").write_bytes(b"")
    manifest = tmp_path / "album.yaml"
    album = _album(tmp_path)

    YamlManifestWriter().save(manifest, album)
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))

    assert data["cover"] == "cover.jpg"
    assert data["tracks"][0]["versions"][0]["audio"] == "vocals.wav"
    assert data["tracks"][0]["sources"]["studio"]["id"] == "584791181"


def test_save_uses_lf_line_endings(tmp_path: Path) -> None:
    """The manifest follows the project line-ending convention."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    (tmp_path / "vocals.wav").write_bytes(b"")
    manifest = tmp_path / "album.yaml"

    YamlManifestWriter().save(manifest, _album(tmp_path))
    raw = manifest.read_bytes()

    assert b"\r\n" not in raw
    assert raw.endswith(b"\n")


def test_save_omits_project_sources_and_versions_when_absent(tmp_path: Path) -> None:
    """Optional blocks do not appear in the written YAML."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    manifest = tmp_path / "album.yaml"
    album = Album(
        artist="LISA",
        title="Christmas Came Early",
        year=2026,
        cover=tmp_path / "cover.jpg",
        tracks=(Track(number=1, title="Christmas Came Early"),),
    )

    YamlManifestWriter().save(manifest, album)
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))

    track = data["tracks"][0]
    assert "project" not in track
    assert "sources" not in track
    assert "versions" not in track
    assert data["cover"] == "cover.jpg"


def test_save_quotes_numeric_ids(tmp_path: Path) -> None:
    """A numeric-looking id is written as a string and loads back as one."""
    (tmp_path / "cover.jpg").write_bytes(b"")
    manifest = tmp_path / "album.yaml"
    album = Album(
        artist="LISA",
        title="Christmas Came Early",
        year=2026,
        cover=tmp_path / "cover.jpg",
        tracks=(
            Track(
                number=1,
                title="Christmas Came Early",
                sources=TrackSources(studio=TrackSource(provider="tidal", id="584791181")),
            ),
        ),
    )

    YamlManifestWriter().save(manifest, album)
    text = manifest.read_text(encoding="utf-8")
    loaded = YamlManifestLoader().load(manifest)

    assert "'584791181'" in text or '"584791181"' in text
    assert loaded.tracks[0].sources.studio is not None
    assert loaded.tracks[0].sources.studio.id == "584791181"


def test_save_then_load_preserves_existing_versions_and_order(tmp_path: Path) -> None:
    """Labels and audio files survive a save and load cycle."""
    manifest = _write(tmp_path)
    album = YamlManifestLoader().load(manifest)

    YamlManifestWriter().save(manifest, album)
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
    album_dir = tmp_path / "in" / "album"
    album_dir.mkdir(parents=True)
    (album_dir / "cover.jpg").write_bytes(b"")
    (album_dir / "mix.wav").write_bytes(b"")
    (album_dir / "vocals.wav").write_bytes(b"")
    manifest = album_dir / "album.yaml"
    manifest.write_text(VALID, encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    relative_manifest = Path("in") / "album" / "album.yaml"

    album = YamlManifestLoader().load(relative_manifest)
    assert album.cover.is_file()
    YamlManifestWriter().save(relative_manifest, album)

    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    assert data["cover"] == "cover.jpg"
    assert data["tracks"][0]["versions"][0]["audio"] == "mix.wav"
    assert data["tracks"][0]["versions"][1]["audio"] == "vocals.wav"


def test_save_uses_absolute_paths_for_files_outside_the_manifest_folder(tmp_path: Path) -> None:
    """Files outside the manifest folder keep an absolute path."""
    outside = tmp_path / "outside.jpg"
    outside.write_bytes(b"")
    folder = tmp_path / "album"
    folder.mkdir()
    manifest = folder / "album.yaml"
    album = Album(
        artist="LISA",
        title="Christmas Came Early",
        year=2026,
        cover=outside,
        tracks=(Track(number=1, title="Christmas Came Early"),),
    )

    YamlManifestWriter().save(manifest, album)
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))

    assert data["cover"] == str(outside)
