"""Tests for the album manifest vocabulary."""

from pathlib import Path

import pytest

from l16a.domain.album import (
    Album,
    SourceRole,
    Track,
    TrackSource,
    TrackSources,
    TrackVersion,
    sanitize_project_name,
)
from l16a.domain.thumbnail import ThumbnailLabel


def _version(label: ThumbnailLabel = ThumbnailLabel.INSTRUMENTAL) -> TrackVersion:
    return TrackVersion(label=label, audio=Path("audio.wav"))


def _album(*tracks: Track, artist: str = "LISA", title: str = "Christmas Came Early") -> Album:
    return Album(
        artist=artist,
        title=title,
        year=2026,
        cover=Path("cover.jpg"),
        tracks=tracks,
    )


def test_release_name_joins_artist_title_label_and_number() -> None:
    """The file name follows the convention used for every upload."""
    album = _album(Track(number=1, title="Christmas Came Early", versions=(_version(),)))

    name = album.release_name(album.tracks[0], album.tracks[0].versions[0])

    assert name == "LISA - Christmas Came Early [INSTRUMENTAL] (01)"


def test_release_name_pads_the_track_number_to_two_digits() -> None:
    """Track twelve prints as 12, track one as 01."""
    album = _album(Track(number=12, title="Song", versions=(_version(),)))

    assert album.release_name(album.tracks[0], album.tracks[0].versions[0]).endswith("(12)")


def test_a_track_without_versions_is_allowed_while_sources_are_resolved() -> None:
    """Manifests can exist before any output version is chosen."""
    track = Track(number=1, title="Song")

    assert track.versions == ()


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
        _album(Track(number=1, title="Song"), artist="  ")


def test_an_album_without_a_title_is_rejected() -> None:
    """The album title is required metadata."""
    with pytest.raises(ValueError, match="album title"):
        _album(Track(number=1, title="Song"), title=" ")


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


def test_default_project_name_numbers_artist_and_title() -> None:
    """An explicit name can be omitted; the default follows the track numbering."""
    album = _album(Track(number=1, title="Christmas Came Early"))

    assert album.project_name(album.tracks[0]) == "01. LISA - Christmas Came Early"


def test_default_project_name_pads_numbers_for_album_tracks() -> None:
    """Track twelve gets a two-digit prefix."""
    album = _album(Track(number=12, title="Goodbye"))

    assert album.project_name(album.tracks[0]) == "12. LISA - Goodbye"


def test_default_project_name_strips_diacritics_and_illegal_characters() -> None:
    """The folder name is ASCII and Windows-safe while the title is unchanged."""
    album = _album(Track(number=1, title="¿Dónde Estás?"))

    assert album.tracks[0].title == "¿Dónde Estás?"
    assert album.project_name(album.tracks[0]) == "01. LISA - Donde Estas"


def test_sanitize_project_name_collapses_spaces_and_trailing_dots() -> None:
    """Whitespace runs collapse and trailing dots or spaces are removed."""
    assert sanitize_project_name("  a   b... ") == "a b"


def test_explicit_project_name_is_used_verbatim() -> None:
    """A valid explicit name overrides the derived one."""
    album = _album(Track(number=1, title="Christmas Came Early", project="lisa cce"))

    assert album.project_name(album.tracks[0]) == "lisa cce"


@pytest.mark.parametrize(
    "bad_name",
    ["", "  padded", "trailing ", "bad:name", "bad/name", "bad\\name", "what?", "Muñoz", "dot."],
)
def test_invalid_explicit_project_names_are_rejected(bad_name: str) -> None:
    """Explicit names must be safe ASCII folder names."""
    with pytest.raises(ValueError, match="project"):
        Track(number=1, title="Song", project=bad_name)


def test_duplicate_resolved_project_names_are_rejected() -> None:
    """Two tracks cannot share one audiost project folder."""
    with pytest.raises(ValueError, match="duplicate project"):
        _album(
            Track(number=1, title="One", project="same"),
            Track(number=2, title="Two", project="same"),
        )


def test_default_and_explicit_duplicate_project_names_are_rejected() -> None:
    """The uniqueness check includes names derived from metadata."""
    with pytest.raises(ValueError, match="duplicate project"):
        _album(
            Track(number=1, title="Christmas Came Early"),
            Track(number=2, title="Other", project="01. LISA - Christmas Came Early"),
        )


def test_with_resolved_projects_fills_only_missing_names() -> None:
    """Derived names are returned as explicit values without touching the original."""
    album = _album(
        Track(number=1, title="Christmas Came Early"),
        Track(number=2, title="Other", project="custom"),
    )

    resolved = album.with_resolved_projects()

    assert album.tracks[0].project is None
    assert resolved.tracks[0].project == "01. LISA - Christmas Came Early"
    assert resolved.tracks[1].project == "custom"
    assert resolved.with_resolved_projects() == resolved


def test_track_source_normalizes_provider_and_trims_id() -> None:
    """Providers are case-insensitive and ids drop surrounding spaces."""
    source = TrackSource(provider="  TIDAL ", id=" 584791181 ")

    assert source.provider == "tidal"
    assert source.id == "584791181"


def test_track_source_requires_provider_and_id() -> None:
    """Both fields are mandatory and cannot be blank."""
    with pytest.raises(ValueError, match="provider"):
        TrackSource(provider=" ", id="1")
    with pytest.raises(ValueError, match="id"):
        TrackSource(provider="tidal", id=" ")


def test_track_sources_exposes_roles_in_order() -> None:
    """Studio, Atmos and 360RA are retrievable in role order."""
    studio = TrackSource(provider="tidal", id="1")
    atmos = TrackSource(provider="tidal", id="2")
    sony = TrackSource(provider="amazon", id="3")
    sources = TrackSources(studio=studio, atmos=atmos, sony_360ra=sony)

    assert not sources.is_empty()
    assert list(sources.items()) == [
        (SourceRole.STUDIO, studio),
        (SourceRole.ATMOS, atmos),
        (SourceRole.SONY_360RA, sony),
    ]
    assert sources.for_role(SourceRole.STUDIO) == studio
    assert sources.for_role(SourceRole.ATMOS) == atmos
    assert sources.for_role(SourceRole.SONY_360RA) == sony


def test_track_sources_can_hold_only_atmos() -> None:
    """A track may resolve only one role."""
    sources = TrackSources(atmos=TrackSource(provider="tidal", id="2"))

    assert [(role, source.id) for role, source in sources.items()] == [(SourceRole.ATMOS, "2")]
    assert sources.for_role(SourceRole.STUDIO) is None


def test_empty_track_sources_reports_empty() -> None:
    """Fresh track sources have no roles."""
    assert TrackSources().is_empty()
    assert TrackSources().items() == ()


def test_source_roles_map_to_the_audiost_file_stems() -> None:
    """Studio keeps its name, Atmos is dolby.m4a and 360RA is 360ra.*."""
    assert SourceRole.STUDIO.project_stem == "studio"
    assert SourceRole.ATMOS.project_stem == "dolby"
    assert SourceRole.SONY_360RA.project_stem == "360ra"
    assert SourceRole.SONY_360RA.value == "360ra"
    assert SourceRole.STUDIO.source_extensions == frozenset({".flac", ".wav", ".mp3", ".m4a"})
    assert SourceRole.ATMOS.source_extensions == frozenset({".m4a"})
    assert SourceRole.SONY_360RA.source_extensions == frozenset({".mp4", ".m4a", ".mhas"})
