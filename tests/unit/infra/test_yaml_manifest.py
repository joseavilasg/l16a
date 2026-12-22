"""Tests for the YAML album manifest loader."""

from pathlib import Path

import pytest

from l16a.domain.thumbnail import ThumbnailLabel
from l16a.infra.yaml_manifest import YamlManifestLoader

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


def _write(tmp_path: Path, text: str = VALID) -> Path:
    for name in ("cover.jpg", "mix.wav", "vocals.wav"):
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


def test_load_reports_a_missing_audio_file(tmp_path: Path) -> None:
    """The manifest cannot point at audio that is not there."""
    manifest = _write(tmp_path)
    (tmp_path / "vocals.wav").unlink()

    with pytest.raises(ValueError, match="audio file not found"):
        YamlManifestLoader().load(manifest)
