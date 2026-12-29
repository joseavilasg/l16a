"""Tests for the workspace manifest vocabulary."""

from pathlib import Path

import pytest

from l16a.domain.thumbnail import ThumbnailLabel
from l16a.domain.workspace import (
    SourceRole,
    Track,
    TrackSource,
    TrackSources,
    TrackVersion,
    Workspace,
    sanitize_audiost_project_name,
)


def _version(label: ThumbnailLabel = ThumbnailLabel.INSTRUMENTAL) -> TrackVersion:
    return TrackVersion(label=label, audio=Path("audio.wav"))


def _track(  # noqa: PLR0913
    number: int = 1,
    title: str = "Song",
    *,
    artist: str = "LISA",
    album: str = "Christmas Came Early",
    year: int = 2026,
    cover: Path = Path("cover.jpg"),
    versions: tuple[TrackVersion, ...] = (),
    audiost_project: str | None = None,
    sources: TrackSources | None = None,
) -> Track:
    return Track(
        number=number,
        title=title,
        artist=artist,
        album=album,
        year=year,
        cover=cover,
        versions=versions,
        audiost_project=audiost_project,
        sources=sources if sources is not None else TrackSources(),
    )


def _workspace(*tracks: Track, name: str = "Christmas Came Early") -> Workspace:
    return Workspace(name=name, tracks=tracks)


def test_release_name_joins_artist_title_label_and_number() -> None:
    """The file name follows the convention used for every upload."""
    workspace = _workspace(_track(title="Christmas Came Early", versions=(_version(),)))

    name = workspace.release_name(workspace.tracks[0], workspace.tracks[0].versions[0])

    assert name == "LISA - Christmas Came Early [INSTRUMENTAL] (01)"


def test_release_name_pads_the_track_number_to_two_digits() -> None:
    """Track twelve prints as 12, track one as 01."""
    workspace = _workspace(_track(number=12, title="Song", versions=(_version(),)))

    assert workspace.release_name(workspace.tracks[0], workspace.tracks[0].versions[0]).endswith(
        "(12)"
    )


def test_a_track_without_versions_is_allowed_while_sources_are_resolved() -> None:
    """Manifests can exist before any output version is chosen."""
    track = _track()

    assert track.versions == ()


def test_a_track_without_a_title_is_rejected() -> None:
    """The title prints on the thumbnail, so it cannot be blank."""
    with pytest.raises(ValueError, match="title"):
        _track(title="   ")


def test_a_non_positive_track_number_is_rejected() -> None:
    """Track numbering starts at one."""
    with pytest.raises(ValueError, match="number"):
        _track(number=0)


def test_track_release_metadata_is_required() -> None:
    """Artist, album, year and cover are stored on each track."""
    with pytest.raises(ValueError, match="artist"):
        _track(artist="  ")
    with pytest.raises(ValueError, match="album"):
        _track(album=" ")
    with pytest.raises(ValueError, match="year"):
        _track(year=0)
    with pytest.raises(ValueError, match="title"):
        _track(title="")


def test_a_workspace_without_a_name_is_rejected() -> None:
    """Every workspace has a visible name."""
    with pytest.raises(ValueError, match="workspace name"):
        Workspace(name=" ")


def test_a_workspace_without_tracks_is_allowed() -> None:
    """A workspace starts as a shell before tracks are added."""
    workspace = Workspace(name="New workspace")

    assert workspace.tracks == ()


def test_tracks_may_have_different_release_metadata() -> None:
    """A random workspace keeps cover, year and album per track."""
    first = _track(number=1, title="One", artist="Artist A", album="Album A", year=2001)
    second = _track(number=2, title="Two", artist="Artist B", album="Album B", year=2020)

    workspace = _workspace(first, second)

    assert [track.cover for track in workspace.tracks] == [Path("cover.jpg"), Path("cover.jpg")]
    assert workspace.tracks[1].artist == "Artist B"


def test_default_audiost_project_name_numbers_artist_and_title() -> None:
    """An explicit name can be omitted; the default follows the track numbering."""
    workspace = _workspace(_track(title="Christmas Came Early"))

    assert workspace.audiost_project_name(workspace.tracks[0]) == "01. LISA - Christmas Came Early"


def test_default_audiost_project_name_pads_numbers_for_tracks() -> None:
    """Track twelve gets a two-digit prefix."""
    workspace = _workspace(_track(number=12, title="Goodbye"))

    assert workspace.audiost_project_name(workspace.tracks[0]) == "12. LISA - Goodbye"


def test_default_audiost_project_name_strips_diacritics_and_illegal_characters() -> None:
    """The folder name is ASCII and Windows-safe while the title is unchanged."""
    workspace = _workspace(_track(title="¿Dónde Estás?"))

    assert workspace.tracks[0].title == "¿Dónde Estás?"
    assert workspace.audiost_project_name(workspace.tracks[0]) == "01. LISA - Donde Estas"


def test_sanitize_audiost_project_name_collapses_spaces_and_trailing_dots() -> None:
    """Whitespace runs collapse and trailing dots or spaces are removed."""
    assert sanitize_audiost_project_name("  a   b... ") == "a b"


def test_explicit_audiost_project_name_is_used_verbatim() -> None:
    """A valid explicit name overrides the derived one."""
    workspace = _workspace(_track(audiost_project="lisa cce"))

    assert workspace.audiost_project_name(workspace.tracks[0]) == "lisa cce"


@pytest.mark.parametrize(
    "bad_name",
    ["", "  padded", "trailing ", "bad:name", "bad/name", "bad\\name", "what?", "Muñoz", "dot."],
)
def test_invalid_explicit_audiost_project_names_are_rejected(bad_name: str) -> None:
    """Explicit names must be safe ASCII folder names."""
    with pytest.raises(ValueError, match="audiost_project"):
        _track(audiost_project=bad_name)


def test_duplicate_resolved_audiost_project_names_are_rejected() -> None:
    """Two tracks cannot share one audiost project folder."""
    with pytest.raises(ValueError, match="duplicate audiost_project"):
        _workspace(
            _track(number=1, title="One", audiost_project="same"),
            _track(number=2, title="Two", audiost_project="same"),
        )


def test_default_and_explicit_duplicate_audiost_project_names_are_rejected() -> None:
    """The uniqueness check includes names derived from metadata."""
    with pytest.raises(ValueError, match="duplicate audiost_project"):
        _workspace(
            _track(number=1, title="Christmas Came Early"),
            _track(number=2, title="Other", audiost_project="01. LISA - Christmas Came Early"),
        )


def test_with_resolved_audiost_projects_fills_only_missing_names() -> None:
    """Derived names are returned as explicit values without touching the original."""
    workspace = _workspace(
        _track(number=1, title="Christmas Came Early"),
        _track(number=2, title="Other", audiost_project="custom"),
    )

    resolved = workspace.with_resolved_audiost_projects()

    assert workspace.tracks[0].audiost_project is None
    assert resolved.tracks[0].audiost_project == "01. LISA - Christmas Came Early"
    assert resolved.tracks[1].audiost_project == "custom"
    assert resolved.with_resolved_audiost_projects() == resolved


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
    assert SourceRole.STUDIO.source_stem == "studio"
    assert SourceRole.ATMOS.source_stem == "dolby"
    assert SourceRole.SONY_360RA.source_stem == "360ra"
    assert SourceRole.SONY_360RA.value == "360ra"
    assert SourceRole.STUDIO.source_extensions == frozenset({".flac", ".wav", ".mp3", ".m4a"})
    assert SourceRole.ATMOS.source_extensions == frozenset({".m4a"})
    assert SourceRole.SONY_360RA.source_extensions == frozenset({".mp4", ".m4a", ".mhas"})
