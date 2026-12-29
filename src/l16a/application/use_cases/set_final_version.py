"""Set or clear the final release version of a track variant."""

from __future__ import annotations

import os
from dataclasses import replace
from pathlib import Path

from l16a.application.ports.manifest_loader import ManifestLoader
from l16a.application.ports.manifest_writer import ManifestWriter
from l16a.application.ports.review_catalog import ReviewCatalogPort
from l16a.domain.review import ReviewFileArea
from l16a.domain.thumbnail import ThumbnailLabel
from l16a.domain.workspace import Track, TrackVersion, Workspace

FINAL_VARIANT_LABELS: dict[str, ThumbnailLabel] = {
    "Instrumental": ThumbnailLabel.INSTRUMENTAL,
    "Vocals Only": ThumbnailLabel.VOCALS_ONLY,
    "Dolby Atmos Mix": ThumbnailLabel.DOLBY_ATMOS_MIX,
    "360RA Mix": ThumbnailLabel.REALITY_AUDIO_MIX,
}


class SetFinalVersion:
    """Persist the final version declared for one track variant."""

    def __init__(
        self,
        catalog: ReviewCatalogPort,
        loader: ManifestLoader,
        writer: ManifestWriter,
    ) -> None:
        """Store the catalog and the workspace manifest collaborators."""
        self._catalog = catalog
        self._loader = loader
        self._writer = writer

    def execute(
        self,
        manifest: Path,
        track_number: int,
        variant: str,
        file_id: str | None,
    ) -> Workspace:
        """Update `manifest` and return the saved workspace."""
        label = FINAL_VARIANT_LABELS.get(variant)
        if label is None:
            msg = f"invalid review variant: {variant!r}"
            raise ValueError(msg)
        workspace = self._loader.load(manifest)
        track = next((item for item in workspace.tracks if item.number == track_number), None)
        if track is None:
            msg = f"track not found: {track_number}"
            raise ValueError(msg)
        versions = tuple(version for version in track.versions if version.label is not label)
        if file_id is not None:
            audio = self._selected_audio(workspace, track, file_id)
            relative = Path(os.path.relpath(audio, manifest.parent))
            versions = (*versions, TrackVersion(label=label, audio=relative))
        updated_track = replace(track, versions=versions)
        updated = replace(
            workspace,
            tracks=tuple(
                updated_track if item.number == track_number else item for item in workspace.tracks
            ),
        )
        self._writer.save(manifest, updated)
        return updated

    def _selected_audio(self, workspace: Workspace, track: Track, file_id: str) -> Path:
        audiost_project = workspace.audiost_project_name(track)
        found = self._catalog.catalog(audiost_project)
        selected = next((item for item in found.outputs if item.id == file_id), None)
        if selected is None or selected.area is not ReviewFileArea.POSTPROCESSED:
            msg = f"file is not a postprocessed output of track {track.number:02d}"
            raise ValueError(msg)
        return self._catalog.resolve_file(file_id)
