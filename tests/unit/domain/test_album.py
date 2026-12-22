"""Tests for the album manifest vocabulary."""

from pathlib import Path

import pytest

from l16a.domain.album import Album, Track, TrackVersion
from l16a.domain.thumbnail import ThumbnailLabel


def _version(label: ThumbnailLabel = ThumbnailLabel.INSTRUMENTAL) -> TrackVersion:
    return TrackVersion(label=label, audio=Path("audio.wav"))


def test_release_name_joins_artist_title_label_and_number() -> None:
    """The file name follows the convention used for every upload."""
    album = Album(
        artist="LISA",
        title="Christmas Came Early",
        year=2026,
        cover=Path("cover.jpg"),
        tracks=(Track(number=1, title="Christmas Came Early", versions=(_version(),)),),
    )

    name = album.release_name(album.tracks[0], album.tracks[0].versions[0])

    assert name == "LISA - Christmas Came Early [INSTRUMENTAL] (01)"


def test_release_name_pads_the_track_number_to_two_digits() -> None:
    """Track twelve prints as 12, track one as 01."""
    album = Album(
        artist="LISA",
        title="Album",
        year=2026,
        cover=Path("cover.jpg"),
        tracks=(Track(number=12, title="Song", versions=(_version(),)),),
    )

    assert album.release_name(album.tracks[0], album.tracks[0].versions[0]).endswith("(12)")


def test_a_track_without_versions_is_rejected() -> None:
    """A track with nothing to publish is a manifest error."""
    with pytest.raises(ValueError, match="version"):
        Track(number=1, title="Song", versions=())


def test_a_track_without_a_title_is_rejected() -> None:
    """The title prints on the thumbnail, so it cannot be blank."""
    with pytest.raises(ValueError, match="title"):
        Track(number=1, title="   ", versions=(_version(),))


def test_a_non_positive_track_number_is_rejected() -> None:
    """Track numbering starts at one."""
    with pytest.raises(ValueError, match="number"):
        Track(number=0, title="Song", versions=(_version(),))


def test_an_album_without_an_artist_is_rejected() -> None:
    """The artist prefix names every output file."""
    with pytest.raises(ValueError, match="artist"):
        Album(
            artist="  ",
            title="Album",
            year=2026,
            cover=Path("cover.jpg"),
            tracks=(Track(number=1, title="Song", versions=(_version(),)),),
        )


def test_an_album_without_a_title_is_rejected() -> None:
    """The album title is required metadata."""
    with pytest.raises(ValueError, match="album title"):
        Album(
            artist="LISA",
            title=" ",
            year=2026,
            cover=Path("cover.jpg"),
            tracks=(Track(number=1, title="Song", versions=(_version(),)),),
        )


def test_an_album_without_tracks_is_rejected() -> None:
    """An album with nothing to build is a manifest error."""
    with pytest.raises(ValueError, match="track"):
        Album(
            artist="LISA",
            title="Album",
            year=2026,
            cover=Path("cover.jpg"),
            tracks=(),
        )
