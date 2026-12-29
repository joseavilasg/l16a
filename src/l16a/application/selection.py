"""Track selection shared by workspace use cases."""

from l16a.domain.workspace import Track, Workspace


def select_tracks(workspace: Workspace, track_number: int | None) -> tuple[Track, ...]:
    """Return the selected track, or every track when no number is given."""
    if track_number is None:
        return workspace.tracks
    for track in workspace.tracks:
        if track.number == track_number:
            return (track,)
    msg = f"track {track_number:02d} not found in workspace {workspace.name!r}"
    raise ValueError(msg)
