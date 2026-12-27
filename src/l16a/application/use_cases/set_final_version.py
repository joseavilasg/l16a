"""Set or clear the final release version of a track variant."""

from __future__ import annotations

import os
from dataclasses import replace
from pathlib import Path

from l16a.application.ports.manifest_loader import ManifestLoader
from l16a.application.ports.manifest_writer import ManifestWriter
from l16a.application.ports.review_catalog import ReviewCatalogPort
from l16a.domain.album import Album, Track, TrackVersion
from l16a.domain.review import ReviewFileArea
from l16a.domain.thumbnail import ThumbnailLabel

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
        """Store the catalog and the album manifest collaborators."""
        self._catalog = catalog
        self._loader = loader
        self._writer = writer

    def execute(
        self,
        manifest: Path,
        track_number: int,
        variant: str,
        file_id: str | None,
    ) -> Album:
        """Update `manifest` and return the saved album."""
        label = FINAL_VARIANT_LABELS.get(variant)
        if label is None:
            msg = f"invalid review variant: {variant!r}"
            raise ValueError(msg)
        album = self._loader.load(manifest)
        track = next((item for item in album.tracks if item.number == track_number), None)
        if track is None:
            msg = f"track not found: {track_number}"
            raise ValueError(msg)
        versions = tuple(version for version in track.versions if version.label is not label)
        if file_id is not None:
            audio = self._selected_audio(album, track, file_id)
            relative = Path(os.path.relpath(audio, manifest.parent))
            versions = (*versions, TrackVersion(label=label, audio=relative))
        updated_track = replace(track, versions=versions)
        updated = replace(
            album,
            tracks=tuple(
                updated_track if item.number == track_number else item for item in album.tracks
            ),
        )
        self._writer.save(manifest, updated)
        return updated

    def _selected_audio(self, album: Album, track: Track, file_id: str) -> Path:
        project = album.project_name(track)
        found = self._catalog.catalog(project)
        selected = next((item for item in found.outputs if item.id == file_id), None)
        if selected is None or selected.area is not ReviewFileArea.POSTPROCESSED:
            msg = f"file is not a postprocessed output of track {track.number:02d}"
            raise ValueError(msg)
        return self._catalog.resolve_file(file_id)
