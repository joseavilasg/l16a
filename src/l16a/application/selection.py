"""Track selection shared by album use cases."""

from l16a.domain.album import Album, Track


def select_tracks(album: Album, track_number: int | None) -> tuple[Track, ...]:
    """Return the selected track, or every track when no number is given."""
    if track_number is None:
        return album.tracks
    for track in album.tracks:
        if track.number == track_number:
            return (track,)
    msg = f"track {track_number:02d} not found in {album.artist} - {album.title}"
    raise ValueError(msg)
