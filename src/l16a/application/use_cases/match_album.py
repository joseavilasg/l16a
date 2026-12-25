"""Resolve provider ids for an album manifest."""

from dataclasses import replace
from pathlib import Path

from l16a.application.ports.manifest_writer import ManifestWriter
from l16a.application.ports.track_matcher import TrackMatcher
from l16a.domain.album import Album, Track, TrackSource, TrackSources
from l16a.domain.match import MatchReport, MatchResolution


class MatchAlbum:
    """Match every track, store the resolved ids and persist the manifest."""

    def __init__(self, matcher: TrackMatcher, writer: ManifestWriter) -> None:
        """Store the matcher and the manifest writer."""
        self._matcher = matcher
        self._writer = writer

    def execute(
        self,
        album: Album,
        manifest: Path,
        providers: tuple[str, ...],
        *,
        force: bool = False,
    ) -> MatchReport:
        """Resolve `album`, save the matched sources and return the report."""
        report = self._matcher.match(album, providers)
        matches = {track_match.number: track_match for track_match in report.tracks}
        resolved = album.with_resolved_projects()
        updated_tracks: list[Track] = []
        for track in resolved.tracks:
            track_match = matches.get(track.number)
            if track_match is None:
                msg = f"matcher returned no result for track {track.number:02d}"
                raise RuntimeError(msg)
            updated_tracks.append(
                replace(
                    track,
                    sources=TrackSources(
                        studio=_pick_source(track.sources.studio, track_match.studio, force),
                        atmos=_pick_source(track.sources.atmos, track_match.atmos, force),
                        sony_360ra=_pick_source(
                            track.sources.sony_360ra, track_match.sony_360ra, force
                        ),
                    ),
                )
            )
        updated = Album(
            artist=resolved.artist,
            title=resolved.title,
            year=resolved.year,
            cover=resolved.cover,
            tracks=tuple(updated_tracks),
        )
        if updated != album:
            self._writer.save(manifest, updated)
        return report


def _pick_source(
    existing: TrackSource | None,
    resolution: MatchResolution,
    force: bool,
) -> TrackSource | None:
    candidate = resolution.source()
    if candidate is None:
        return existing
    if existing is None or force:
        return candidate
    return existing
