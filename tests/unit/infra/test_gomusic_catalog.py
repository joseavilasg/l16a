"""Tests for the gomusic source catalog adapter."""

from __future__ import annotations

import json
from collections.abc import Sequence
from pathlib import Path

import pytest

from l16a.domain.source_catalog import (
    ProviderSearchState,
    SourceCatalogError,
)
from l16a.infra.gomusic import GomusicConfig
from l16a.infra.gomusic_catalog import GomusicSourceCatalog
from l16a.infra.process import CommandOutput, OutputCallback


class _FakeRunner:
    def __init__(self, stdout: str, returncode: int = 0, stderr: str = "") -> None:
        self.stdout = stdout
        self.returncode = returncode
        self.stderr = stderr
        self.calls: list[tuple[list[str], str | None, Path | None]] = []

    def run(
        self,
        arguments: Sequence[str],
        stdin: str | None = None,
        cwd: Path | None = None,
        on_output: OutputCallback | None = None,
    ) -> CommandOutput:
        del on_output
        self.calls.append((list(arguments), stdin, cwd))
        return CommandOutput(stdout=self.stdout, stderr=self.stderr, returncode=self.returncode)


def test_providers_parses_capabilities() -> None:
    runner = _FakeRunner(
        json.dumps(
            {
                "providers": [
                    {
                        "id": "deezer",
                        "name": "Deezer",
                        "available": True,
                        "reason": "",
                        "subscription": "Free",
                        "capabilities": {
                            "variants": ["STANDARD"],
                            "quality": ["MP3_128"],
                        },
                    }
                ]
            }
        )
    )
    catalog = GomusicSourceCatalog(
        GomusicConfig(executable="gomusic", config=Path("C:/gomusic/config.toml")),
        runner,
    )

    providers = catalog.providers()

    assert len(providers) == 1
    assert providers[0].subscription == "Free"
    assert providers[0].qualities == ("MP3_128",)
    assert providers[0].state.value == "unavailable"
    arguments, stdin, cwd = runner.calls[0]
    assert arguments == ["gomusic", "-c", str(Path("C:/gomusic/config.toml")), "api", "providers"]
    assert stdin is None
    assert cwd == Path("C:/gomusic/config.toml").parent


def test_search_parses_status_and_duration() -> None:
    runner = _FakeRunner(
        json.dumps(
            {
                "providers": [
                    {"id": "tidal", "status": "ready", "reason": ""},
                    {"id": "deezer", "status": "unavailable", "reason": "timed out"},
                ],
                "results": [
                    {
                        "provider": "tidal",
                        "kind": "track",
                        "id": "584791181",
                        "title": "Demo",
                        "artists": ["Artist"],
                        "album": "Demo",
                        "albumId": "584791180",
                        "upc": "123456789012",
                        "isrc": "USRC12345678",
                        "trackNumber": 4,
                        "durationMs": 175000,
                        "variant": "STANDARD",
                        "explicit": True,
                        "quality": {
                            "format": "flac",
                            "bitrate": 0,
                            "sampleRate": 48,
                            "bitDepth": 24,
                        },
                        "url": "https://tidal.com/track/584791181",
                    }
                ],
            }
        )
    )
    catalog = GomusicSourceCatalog(GomusicConfig(), runner)

    report = catalog.search("Demo", kind="track", providers=("tidal", "deezer"), limit=5)

    assert report.providers[1].status is ProviderSearchState.UNAVAILABLE
    assert report.providers[1].reason == "timed out"
    candidate = report.results[0]
    assert candidate.track_number == 4
    assert candidate.duration_ms == 175000
    assert candidate.explicit is True
    assert candidate.upc == "123456789012"
    assert candidate.isrc == "USRC12345678"
    assert candidate.role is not None
    assert candidate.role.value == "studio"
    assert candidate.quality is not None
    assert candidate.quality.sample_rate == 48
    arguments, stdin, _ = runner.calls[0]
    assert arguments[-2:] == ["api", "search"]
    assert stdin is not None
    payload = json.loads(stdin)
    assert payload == {
        "query": "Demo",
        "type": "track",
        "page": 0,
        "limit": 5,
        "providers": ["tidal", "deezer"],
    }


def test_album_parses_real_response_aliases() -> None:
    runner = _FakeRunner(
        json.dumps(
            {
                "provider": "tidal",
                "id": "584791180",
                "title": "Demo",
                "artist": "Artist",
                "upc": "123456789012",
                "year": 2026,
                "coverUrl": "https://cover/demo.jpg",
                "variant": "STANDARD",
                "explicit": True,
                "quality": {
                    "format": "flac",
                    "bitrate": 0,
                    "sampleRate": 48,
                    "bitDepth": 24,
                },
                "url": "https://tidal.com/album/584791180",
                "tracks": [
                    {
                        "number": 1,
                        "disc": 1,
                        "id": "584791181",
                        "title": "Demo",
                        "artists": ["Artist"],
                        "durationMs": 175000,
                        "isrc": "USRC12602284",
                        "explicit": False,
                        "variant": "STANDARD",
                        "url": "https://tidal.com/track/584791181",
                    }
                ],
            }
        )
    )
    catalog = GomusicSourceCatalog(GomusicConfig(), runner)

    album = catalog.album("tidal", "584791180", "STANDARD")

    assert album.cover_url == "https://cover/demo.jpg"
    assert album.upc == "123456789012"
    assert album.explicit is True
    assert album.tracks[0].duration_ms == 175000
    assert album.tracks[0].isrc == "USRC12602284"
    assert json.loads(runner.calls[0][1] or "{}") == {
        "provider": "tidal",
        "id": "584791180",
        "variant": "STANDARD",
    }


def test_command_error_uses_json_envelope_and_rejects_invalid_output() -> None:
    error_runner = _FakeRunner(
        json.dumps({"ok": False, "error": {"code": "provider_error", "message": "login failed"}}),
        returncode=1,
    )
    catalog = GomusicSourceCatalog(GomusicConfig(), error_runner)
    with pytest.raises(SourceCatalogError, match="login failed"):
        catalog.providers()

    invalid_runner = _FakeRunner("not json")
    invalid_catalog = GomusicSourceCatalog(GomusicConfig(), invalid_runner)
    with pytest.raises(SourceCatalogError, match="invalid gomusic"):
        invalid_catalog.providers()
