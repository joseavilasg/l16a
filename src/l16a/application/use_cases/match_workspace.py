"""Resolve provider ids for a workspace."""

from dataclasses import replace

from l16a.application.ports.track_matcher import TrackMatcher
from l16a.application.ports.workspace_repository import WorkspaceRepository
from l16a.domain.match import MatchReport, MatchResolution
from l16a.domain.workspace import Track, TrackSource, TrackSources, Workspace


class MatchWorkspace:
    """Match every track, store the resolved ids and persist the workspace."""

    def __init__(self, matcher: TrackMatcher, workspaces: WorkspaceRepository) -> None:
        """Store the matcher and the workspace repository."""
        self._matcher = matcher
        self._workspaces = workspaces

    def execute(
        self,
        workspace: Workspace,
        workspace_slug: str,
        providers: tuple[str, ...],
        *,
        force: bool = False,
    ) -> MatchReport:
        """Resolve `workspace`, save the matched sources and return the report."""
        report = self._matcher.match(workspace, providers)
        matches = {track_match.number: track_match for track_match in report.tracks}
        resolved = workspace.with_resolved_audiost_projects()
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
        updated = replace(resolved, tracks=tuple(updated_tracks))
        if updated != workspace:
            self._workspaces.save(workspace_slug, updated)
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
