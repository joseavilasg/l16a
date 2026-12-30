"""Tests for the review workspace catalog and API."""

from __future__ import annotations

import base64
import json
import shutil
import struct
import wave
from pathlib import Path
from typing import Protocol, cast

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from l16a.application.ports.source_catalog import SourceCatalogPort
from l16a.application.profiles import ProfilesService
from l16a.application.source_search import SourceSearchService
from l16a.application.use_cases.set_final_version import SetFinalVersion
from l16a.domain.sony360ra import Sony360RAProfileLayout
from l16a.domain.source_catalog import (
    ProviderCapability,
    ProviderSearchState,
    ProviderSearchStatus,
    SearchQuality,
    SourceAlbum,
    SourceAlbumTrack,
    SourceCatalogError,
    SourceSearchCandidate,
    SourceSearchReport,
)
from l16a.domain.thumbnail import ThumbnailLabel
from l16a.domain.workspace import Track, Workspace
from l16a.infra.audiost_review import AudiostReviewCatalog
from l16a.infra.database import TrackVersionRow, create_session_factory
from l16a.infra.ffmpeg.subtraction import FfmpegAudioSubtractor
from l16a.infra.media_catalog import SqlAlchemyMediaCatalog
from l16a.infra.profiles import SqlAlchemyProfilesRepository
from l16a.infra.review_store import SqlAlchemyReviewStore
from l16a.infra.settings import PathsSettings, Settings, StorageSettings
from l16a.infra.sony360ra_profiles import (
    Sony360RAProfileImporter,
    Sony360RAProfileMaterializer,
)
from l16a.infra.workspace_repository import SqlAlchemyWorkspaceRepository
from l16a.presentation.review_api import (
    CatalogSchema,
    ReviewServices,
    WorkspaceSchema,
    create_review_app,
)

AUDIOST_PROJECT = "01. Artist - Demo"
WORKSPACE_SLUG = "demo"
COVER_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII="
)


def _write_wav(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(48000)
        frames = b"".join(struct.pack("<hh", 1200, 600) for _ in range(48000))
        handle.writeframes(frames)


def _settings(tmp_path: Path) -> Settings:
    return Settings(
        paths=PathsSettings(
            workspaces_in=tmp_path / "in",
            workspaces_out=tmp_path / "out",
            audiost_input=tmp_path / "audiost" / "input",
            audiost_output=tmp_path / "audiost" / "output",
        ),
        storage=StorageSettings(database=tmp_path / "l16a.db"),
    )


def _toml_path(settings: Settings) -> Path:
    assert settings.paths.audiost_input is not None
    return settings.paths.audiost_input / AUDIOST_PROJECT / "360ra.toml"


def _workspace_tree(tmp_path: Path) -> Settings:
    settings = _settings(tmp_path)
    workspace_dir = settings.paths.workspaces_in / WORKSPACE_SLUG
    workspace_dir.mkdir(parents=True)
    (workspace_dir / "cover.png").write_bytes(COVER_PNG)
    repository = _repository(settings)
    repository.create(WORKSPACE_SLUG, "Demo")
    repository.save(
        WORKSPACE_SLUG,
        Workspace(
            name="Demo",
            tracks=(
                Track(
                    number=1,
                    title="Demo",
                    artist="Artist",
                    album="Demo",
                    year=2026,
                    cover=workspace_dir / "cover.png",
                    audiost_project=AUDIOST_PROJECT,
                ),
            ),
        ),
    )
    input_dir = settings.paths.audiost_input
    output_dir = settings.paths.audiost_output
    assert input_dir is not None
    assert output_dir is not None
    _write_wav(input_dir / AUDIOST_PROJECT / "studio.wav")
    _write_wav(
        output_dir / AUDIOST_PROJECT / "BS-Rofo-SW-Fixed" / "studio" / "inferences" / "a.wav"
    )
    _write_wav(
        output_dir
        / AUDIOST_PROJECT
        / "BS-Rofo-SW-Fixed"
        / "studio"
        / "postprocessed"
        / "studio_instrumental_mix.wav"
    )
    return settings


def _repository(settings: Settings) -> SqlAlchemyWorkspaceRepository:
    return SqlAlchemyWorkspaceRepository(
        create_session_factory(settings.storage.database),
        settings.paths.workspaces_in,
    )


def _profiles_service(settings: Settings) -> ProfilesService:
    input_dir = settings.paths.audiost_input or Path()
    store = SqlAlchemyProfilesRepository(
        create_session_factory(settings.storage.database), input_dir
    )
    layout = Sony360RAProfileLayout()
    Sony360RAProfileImporter(store, layout, input_dir).import_legacy()
    return ProfilesService(
        store,
        {"360ra": layout},
        {"360ra": Sony360RAProfileMaterializer(input_dir)},
    )


def _client(
    settings: Settings,
    source_catalog: SourceCatalogPort | None = None,
) -> TestClient:
    scanner = AudiostReviewCatalog(
        settings.paths.audiost_input or Path(), settings.paths.audiost_output or Path()
    )
    session_factory = create_session_factory(settings.storage.database)
    catalog = SqlAlchemyMediaCatalog(scanner, session_factory)
    repository = _repository(settings)
    return TestClient(
        create_review_app(
            ReviewServices(
                catalog=catalog,
                workspaces=repository,
                review_store=SqlAlchemyReviewStore(session_factory),
                set_final_version=SetFinalVersion(catalog, repository),
                subtractor=FfmpegAudioSubtractor(catalog),
                profiles=_profiles_service(settings),
                source_search=(
                    SourceSearchService(source_catalog, _FakeSourceRoleOrder())
                    if source_catalog is not None
                    else None
                ),
            ),
        ),
        raise_server_exceptions=True,
    )


class _TextResponse(Protocol):
    @property
    def text(self) -> str: ...


def _json(response: _TextResponse) -> object:
    return cast(object, json.loads(response.text))


def test_catalog_discovers_inputs_postprocessed_and_inference(tmp_path: Path) -> None:
    """The catalog separates inputs, postprocessed files and inference files."""
    settings = _workspace_tree(tmp_path)
    catalog = AudiostReviewCatalog(
        settings.paths.audiost_input or Path(), settings.paths.audiost_output or Path()
    )

    result = catalog.catalog(AUDIOST_PROJECT)

    assert [item.relative_path for item in result.inputs] == ["studio.wav"]
    assert [(item.relative_path, item.area.value) for item in result.outputs] == [
        ("BS-Rofo-SW-Fixed/studio/inferences/a.wav", "inference"),
        ("BS-Rofo-SW-Fixed/studio/postprocessed/studio_instrumental_mix.wav", "postprocessed"),
    ]
    assert all(item.channels == 2 for item in result.inputs)
    assert result.inputs[0].id


def test_catalog_rejects_invalid_audiost_project_names(tmp_path: Path) -> None:
    """Path components cannot escape the configured roots."""
    settings = _workspace_tree(tmp_path)
    catalog = AudiostReviewCatalog(
        settings.paths.audiost_input or Path(), settings.paths.audiost_output or Path()
    )

    with pytest.raises(ValueError, match="invalid audiost project name"):
        catalog.catalog("../escape")


def test_review_api_serves_the_spa_for_deep_links(tmp_path: Path) -> None:
    """Built frontend deep links return index.html while unknown API paths stay 404."""
    settings = _workspace_tree(tmp_path)
    static_dir = tmp_path / "dist"
    assets = static_dir / "assets"
    assets.mkdir(parents=True)
    (static_dir / "index.html").write_text('<div id="root"></div>', encoding="utf-8")
    (assets / "app.js").write_text("console.log('ok')", encoding="utf-8")
    scanner = AudiostReviewCatalog(
        settings.paths.audiost_input or Path(), settings.paths.audiost_output or Path()
    )
    session_factory = create_session_factory(settings.storage.database)
    catalog = SqlAlchemyMediaCatalog(scanner, session_factory)
    repository = _repository(settings)
    app = create_review_app(
        ReviewServices(
            catalog=catalog,
            workspaces=repository,
            review_store=SqlAlchemyReviewStore(session_factory),
            set_final_version=SetFinalVersion(catalog, repository),
            subtractor=FfmpegAudioSubtractor(catalog),
            profiles=_profiles_service(settings),
        ),
        static_dir=static_dir,
    )
    with TestClient(app, raise_server_exceptions=True) as client:
        deep_link = client.get(f"/workspaces/{WORKSPACE_SLUG}/tracks/1/instrumental/workspace-1")
        assert deep_link.status_code == 200
        assert "root" in deep_link.text
        assert client.get("/assets/app.js").status_code == 200
        assert client.get("/api/missing").status_code == 404
        assert client.get("/assets/missing.js").status_code == 404


def _write_pcm16_frame(path: Path, frame: tuple[int, ...]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(len(frame))
        handle.setsampwidth(2)
        handle.setframerate(48000)
        handle.writeframes(struct.pack(f"<{len(frame)}h", *frame) * 48000)


def _read_float_wav(path: Path) -> tuple[int, int, int, list[int]]:
    raw = path.read_bytes()
    assert raw[:4] == b"RIFF"
    assert raw[8:12] == b"WAVE"
    offset = 12
    fmt: tuple[int, int, int] | None = None
    data = b""
    while offset + 8 <= len(raw):
        chunk_id = raw[offset : offset + 4]
        size = struct.unpack_from("<I", raw, offset + 4)[0]
        body = raw[offset + 8 : offset + 8 + size]
        if chunk_id == b"fmt ":
            format_tag, channels, sample_rate = struct.unpack_from("<HHI", body, 0)
            bits = struct.unpack_from("<H", body, 14)[0]
            assert format_tag == 3
            assert bits == 32
            fmt = (format_tag, channels, sample_rate)
        elif chunk_id == b"data":
            data = body
        offset += 8 + size + (size % 2)
    assert fmt is not None
    samples = list(struct.unpack(f"<{len(data) // 4}f", data))
    return fmt[1], fmt[2], fmt[0], samples


@pytest.mark.skipif(
    shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None,
    reason="ffmpeg is not installed",
)
def test_review_api_computes_and_caches_subtractions(tmp_path: Path) -> None:
    """The subtraction endpoint mixes float audio, validates terms and caches results."""
    settings = _workspace_tree(tmp_path)
    input_dir = settings.paths.audiost_input
    assert input_dir is not None
    subtract_path = input_dir / AUDIOST_PROJECT / "subtract.wav"
    _write_pcm16_frame(subtract_path, (400, 200))
    channel_path = input_dir / AUDIOST_PROJECT / "channels.wav"
    _write_pcm16_frame(channel_path, (100, 200, 300, 400))
    with _client(settings) as client:
        catalog = CatalogSchema.model_validate(
            _json(client.get(f"/api/audiost-projects/{AUDIOST_PROJECT}/catalog"))
        )
        studio_id = next(item.id for item in catalog.inputs if item.name == "studio.wav")
        subtract_id = next(item.id for item in catalog.inputs if item.name == "subtract.wav")
        response = client.post(
            "/api/subtractions",
            json={"add": [studio_id], "subtract": [subtract_id]},
        )
        assert response.status_code == 200
        result = cast(dict[str, object], _json(response))
        assert result["channels"] == 2
        assert result["sample_rate"] == 48000
        chained = client.post(
            "/api/subtractions",
            json={"add": [studio_id], "subtract": [subtract_id]},
        )
        assert cast(dict[str, object], _json(chained))["id"] == result["id"]
        audio = client.get(str(result["audio_url"]))
        assert audio.status_code == 200
        audio_path = tmp_path / "result.wav"
        audio_path.write_bytes(audio.content)
        channels, sample_rate, _format, samples = _read_float_wav(audio_path)
        assert channels == 2
        assert sample_rate == 48000
        assert samples[0] == pytest.approx(800 / 32768, abs=1e-5)
        assert samples[1] == pytest.approx(400 / 32768, abs=1e-5)

        duplicate = client.post(
            "/api/subtractions",
            json={"add": [studio_id], "subtract": [studio_id]},
        )
        assert duplicate.status_code == 422
        empty = client.post("/api/subtractions", json={"add": [studio_id], "subtract": []})
        assert empty.status_code == 422
        missing = client.post(
            "/api/subtractions",
            json={"add": [studio_id], "subtract": ["not-a-file"]},
        )
        assert missing.status_code in {404, 422}
        missing_detail = cast(dict[str, object], _json(missing))["detail"]
        assert isinstance(missing_detail, dict)
        assert missing_detail["term_id"] == "not-a-file"

        channel_id = next(item.id for item in catalog.inputs if item.name == "channels.wav")
        channel_response = client.post(
            "/api/subtractions",
            json={"add": [studio_id], "subtract": [f"{channel_id}::ch2"]},
        )
        assert channel_response.status_code == 200
        channel_result = cast(dict[str, object], _json(channel_response))
        channel_audio = client.get(str(channel_result["audio_url"]))
        channel_audio_path = tmp_path / "channel-result.wav"
        channel_audio_path.write_bytes(channel_audio.content)
        _channels, _rate, _fmt, channel_samples = _read_float_wav(channel_audio_path)
        assert channel_samples[0] == pytest.approx(1000 / 32768, abs=1e-5)
        assert channel_samples[1] == pytest.approx(600 / 32768, abs=1e-5)


def test_review_api_lists_workspace_catalog_and_audio(tmp_path: Path) -> None:
    """The API exposes workspaces, the real catalog and range-served audio."""
    settings = _workspace_tree(tmp_path)
    with _client(settings) as client:
        workspaces_response = client.get("/api/workspaces")
        assert workspaces_response.status_code == 200
        assert _json(workspaces_response) == [
            {
                "slug": WORKSPACE_SLUG,
                "name": "Demo",
                "track_count": 1,
            }
        ]

        workspace_response = client.get("/api/workspaces/demo")
        assert workspace_response.status_code == 200
        workspace = WorkspaceSchema.model_validate(_json(workspace_response))
        assert workspace.tracks[0].audiost_project == AUDIOST_PROJECT
        assert workspace.tracks[0].artist == "Artist"
        assert workspace.tracks[0].cover.endswith("cover.png")
        assert workspace.tracks[0].versions == []

        catalog_response = client.get(f"/api/audiost-projects/{AUDIOST_PROJECT}/catalog")
        assert catalog_response.status_code == 200
        catalog = CatalogSchema.model_validate(_json(catalog_response))
        assert len(catalog.inputs) == 1
        assert len(catalog.outputs) == 2

        audio_response = client.get(f"/api/files/{catalog.inputs[0].id}/audio")
        assert audio_response.status_code == 200
        assert audio_response.content.startswith(b"RIFF")


def test_review_api_errors_are_typed(tmp_path: Path) -> None:
    """Missing resources return 404 and malformed ids return 400."""
    settings = _workspace_tree(tmp_path)
    with _client(settings) as client:
        assert client.get("/api/workspaces/missing").status_code == 404
        assert client.get("/api/audiost-projects/missing/catalog").status_code == 404
        assert client.get("/api/files/not-a-real-id/audio").status_code == 400


def test_review_api_exposes_artifact_manifests(tmp_path: Path) -> None:
    """Input and output manifests enrich catalog files without hiding unlisted files."""
    settings = _workspace_tree(tmp_path)
    input_root = settings.paths.audiost_input
    output_root = settings.paths.audiost_output
    assert input_root is not None
    assert output_root is not None
    (input_root / AUDIOST_PROJECT / "artifacts.json").write_text(
        json.dumps(
            {
                "version": 1,
                "project": AUDIOST_PROJECT,
                "artifacts": [
                    {
                        "path": "studio.wav",
                        "stage": "studio",
                        "op": "source",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    (output_root / AUDIOST_PROJECT / "artifacts.json").write_text(
        json.dumps(
            {
                "version": 1,
                "project": AUDIOST_PROJECT,
                "artifacts": [
                    {
                        "path": (
                            "BS-Rofo-SW-Fixed/studio/postprocessed/studio_instrumental_mix.wav"
                        ),
                        "model": "BS-Rofo-SW-Fixed",
                        "stage": "studio",
                        "area": "postprocessed",
                        "recipe": {"op": "mix", "stem": "instrumental", "stage": "studio"},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    with _client(settings) as client:
        response = client.get(f"/api/audiost-projects/{AUDIOST_PROJECT}/catalog")
        assert response.status_code == 200
        catalog = CatalogSchema.model_validate(_json(response))
        assert catalog.inputs[0].artifact is not None
        assert catalog.inputs[0].artifact.stage == "studio"
        assert catalog.inputs[0].artifact.op == "source"
        mix = next(item for item in catalog.outputs if item.name == "studio_instrumental_mix.wav")
        assert mix.artifact is not None
        assert mix.artifact.model == "BS-Rofo-SW-Fixed"
        assert mix.artifact.recipe == {
            "op": "mix",
            "stem": "instrumental",
            "stage": "studio",
        }
        legacy = next(item for item in catalog.outputs if item.name == "a.wav")
        assert legacy.artifact is None


def test_review_api_has_no_peaks_route(tmp_path: Path) -> None:
    """Waveforms are rendered from decoded audio, not a peaks endpoint."""
    settings = _workspace_tree(tmp_path)
    with _client(settings) as client:
        response = client.get("/api/files/anything/peaks")
        assert response.status_code == 404


def test_review_api_stores_comments_in_workspace_input(tmp_path: Path) -> None:
    """Review comments round-trip through SQLite."""
    settings = _workspace_tree(tmp_path)
    with _client(settings) as client:
        catalog = CatalogSchema.model_validate(
            _json(client.get(f"/api/audiost-projects/{AUDIOST_PROJECT}/catalog"))
        )
        media_ids = [item.id for item in catalog.inputs] + [item.id for item in catalog.outputs]
        payload = {
            "version": 1,
            "tracks": {
                AUDIOST_PROJECT: {
                    "variants": {
                        "Instrumental": {
                            "comments": [
                                {
                                    "id": "c1",
                                    "text": "Sw keeps a distorted vocal detail.",
                                    "time_seconds": 71.205,
                                    "media_file_id": media_ids[0],
                                },
                                {
                                    "id": "c2",
                                    "text": "Overall impression of the variant.",
                                    "time_seconds": None,
                                    "media_file_id": None,
                                },
                            ],
                            "layouts": [],
                            "formulas": [
                                {
                                    "id": "f1",
                                    "name": "Stored",
                                    "add": [media_ids[0]],
                                    "subtract": [media_ids[1]],
                                }
                            ],
                        }
                    }
                }
            },
        }
        empty = client.get(f"/api/workspaces/{WORKSPACE_SLUG}/review")
        assert empty.status_code == 200
        assert _json(empty) == {"version": 1, "tracks": {}}

        saved = client.put(f"/api/workspaces/{WORKSPACE_SLUG}/review", json=payload)
        assert saved.status_code == 200
        assert _json(saved) == payload

        assert not (settings.paths.workspaces_in / WORKSPACE_SLUG / "review.json").exists()
        stored = SqlAlchemyReviewStore(create_session_factory(settings.storage.database)).load(
            WORKSPACE_SLUG
        )
        assert stored.tracks[AUDIOST_PROJECT]["Instrumental"].comments[0].text == (
            "Sw keeps a distorted vocal detail."
        )
        assert stored.tracks[AUDIOST_PROJECT]["Instrumental"].formulas[0].name == "Stored"

        loaded = client.get(f"/api/workspaces/{WORKSPACE_SLUG}/review")
        assert loaded.status_code == 200
        assert _json(loaded) == payload


def test_review_api_rejects_invalid_review_requests(tmp_path: Path) -> None:
    """Invalid slugs, workspaces and review payloads are rejected."""
    settings = _workspace_tree(tmp_path)
    with _client(settings) as client:
        assert client.get("/api/workspaces/missing/review").status_code == 404
        assert client.get("/api/workspaces/bad%20slug/review").status_code in {400, 404}
        with pytest.raises(ValueError, match="invalid workspace slug"):
            SqlAlchemyReviewStore(create_session_factory(settings.storage.database)).load(
                "../escape"
            )
        assert (
            client.put(
                "/api/workspaces/missing/review",
                json={"version": 1, "tracks": {}},
            ).status_code
            == 404
        )
        blank = {
            "version": 1,
            "tracks": {
                AUDIOST_PROJECT: {
                    "variants": {
                        "Instrumental": {"comments": [{"id": "c1", "text": " ", "time_seconds": 1}]}
                    }
                }
            },
        }
        assert client.put(f"/api/workspaces/{WORKSPACE_SLUG}/review", json=blank).status_code == 422
        blank_track = {
            "version": 1,
            "tracks": {
                AUDIOST_PROJECT: {
                    "variants": {
                        "Instrumental": {
                            "comments": [
                                {
                                    "id": "c1",
                                    "text": "ok",
                                    "time_seconds": None,
                                    "media_file_id": "  ",
                                }
                            ]
                        }
                    }
                }
            },
        }
        assert (
            client.put(f"/api/workspaces/{WORKSPACE_SLUG}/review", json=blank_track).status_code
            == 422
        )
        negative = {
            "version": 1,
            "tracks": {
                AUDIOST_PROJECT: {
                    "variants": {
                        "Instrumental": {
                            "comments": [{"id": "c1", "text": "ok", "time_seconds": -1}]
                        }
                    }
                }
            },
        }
        assert (
            client.put(f"/api/workspaces/{WORKSPACE_SLUG}/review", json=negative).status_code == 422
        )
        duplicate = {
            "version": 1,
            "tracks": {
                AUDIOST_PROJECT: {
                    "variants": {
                        "Instrumental": {
                            "comments": [
                                {"id": "c1", "text": "one", "time_seconds": 1},
                                {"id": "c1", "text": "two", "time_seconds": 2},
                            ]
                        }
                    }
                }
            },
        }
        assert (
            client.put(f"/api/workspaces/{WORKSPACE_SLUG}/review", json=duplicate).status_code
            == 422
        )
        saved = client.put(
            f"/api/workspaces/{WORKSPACE_SLUG}/review",
            json={"version": 1, "tracks": {}},
        )
        assert saved.status_code == 200


def test_review_api_stores_workspaces_with_mix_state(tmp_path: Path) -> None:
    """Workspaces round-trip with row order and mix controls."""
    settings = _workspace_tree(tmp_path)
    with _client(settings) as client:
        catalog = CatalogSchema.model_validate(
            _json(client.get(f"/api/audiost-projects/{AUDIOST_PROJECT}/catalog"))
        )
        media_ids = [item.id for item in catalog.outputs]
        payload = {
            "version": 1,
            "tracks": {
                AUDIOST_PROJECT: {
                    "variants": {
                        "Instrumental": {
                            "comments": [],
                            "formulas": [],
                            "layouts": [
                                {
                                    "id": "ws-1",
                                    "name": "SW vs Res",
                                    "rows": [
                                        {
                                            "file_id": media_ids[0],
                                            "mute": False,
                                            "solo": True,
                                            "gain": 3.5,
                                            "balance": -20.0,
                                        },
                                        {
                                            "file_id": media_ids[1],
                                            "mute": True,
                                            "solo": False,
                                            "gain": 0.0,
                                            "balance": 0.0,
                                        },
                                    ],
                                }
                            ],
                        }
                    }
                }
            },
        }
        saved = client.put(f"/api/workspaces/{WORKSPACE_SLUG}/review", json=payload)
        assert saved.status_code == 200
        assert _json(saved) == payload
        loaded = client.get(f"/api/workspaces/{WORKSPACE_SLUG}/review")
        assert loaded.status_code == 200
        assert _json(loaded) == payload

        stored = SqlAlchemyReviewStore(create_session_factory(settings.storage.database)).load(
            WORKSPACE_SLUG
        )
        rows = stored.tracks[AUDIOST_PROJECT]["Instrumental"].layouts[0].rows
        assert [row.file_id for row in rows] == [media_ids[0], media_ids[1]]
        assert rows[0].solo is True
        assert rows[1].mute is True


def test_review_api_rejects_invalid_workspaces(tmp_path: Path) -> None:
    """Workspace ids, rows, names and mix ranges are validated."""
    settings = _workspace_tree(tmp_path)
    base_row: dict[str, object] = {
        "file_id": "sw",
        "mute": False,
        "solo": False,
        "gain": 0.0,
        "balance": 0.0,
    }
    invalid_payloads: list[dict[str, object]] = [
        {
            "id": "ws-1",
            "name": " ",
            "rows": [],
        },
        {
            "id": "ws-1",
            "name": "A",
            "rows": [base_row, base_row],
        },
        {
            "id": "ws-1",
            "name": "A",
            "rows": [{**base_row, "mute": True, "solo": True}],
        },
        {
            "id": "ws-1",
            "name": "A",
            "rows": [{**base_row, "gain": 99.0}],
        },
    ]
    with _client(settings) as client:
        for workspace in invalid_payloads:
            payload = {
                "version": 1,
                "tracks": {
                    AUDIOST_PROJECT: {
                        "variants": {
                            "Instrumental": {
                                "comments": [],
                                "formulas": [],
                                "layouts": [workspace],
                            }
                        }
                    }
                },
            }
            assert (
                client.put(f"/api/workspaces/{WORKSPACE_SLUG}/review", json=payload).status_code
                == 422
            )


def test_review_api_stores_absolute_paths_with_relative_workspace_settings(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Saving a final version with relative settings stores absolute paths."""
    monkeypatch.chdir(tmp_path)
    settings = _workspace_tree(Path())
    with _client(settings) as client:
        catalog_response = client.get(f"/api/audiost-projects/{AUDIOST_PROJECT}/catalog")
        catalog = CatalogSchema.model_validate(_json(catalog_response))
        selected = next(
            item for item in catalog.outputs if item.name == "studio_instrumental_mix.wav"
        )
        chosen = client.put(
            f"/api/workspaces/{WORKSPACE_SLUG}/tracks/1/final",
            json={"variant": "Instrumental", "file_id": selected.id},
        )
        assert chosen.status_code == 200

    with create_session_factory(settings.storage.database)() as session:
        version = session.scalar(select(TrackVersionRow))
        assert version is not None
        audio_path = Path(version.audio_path)
        assert audio_path.is_absolute()
        assert audio_path.is_file()


def test_review_api_sets_and_clears_final_version(tmp_path: Path) -> None:
    """The final selection is stored in SQLite and can be cleared."""
    settings = _workspace_tree(tmp_path)
    with _client(settings) as client:
        catalog_response = client.get(f"/api/audiost-projects/{AUDIOST_PROJECT}/catalog")
        catalog = CatalogSchema.model_validate(_json(catalog_response))
        selected = next(
            item for item in catalog.outputs if item.name == "studio_instrumental_mix.wav"
        )
        chosen = client.put(
            f"/api/workspaces/{WORKSPACE_SLUG}/tracks/1/final",
            json={"variant": "Instrumental", "file_id": selected.id},
        )
        assert chosen.status_code == 200
        album = WorkspaceSchema.model_validate(_json(chosen))
        assert album.tracks[0].versions[0].label == "INSTRUMENTAL"
        loaded_workspace = _repository(settings).load(WORKSPACE_SLUG)
        version = loaded_workspace.tracks[0].versions[0]
        assert version.label is ThumbnailLabel.INSTRUMENTAL
        output_root = settings.paths.audiost_output
        assert output_root is not None
        assert (
            version.audio.resolve()
            == (
                output_root
                / AUDIOST_PROJECT
                / "BS-Rofo-SW-Fixed"
                / "studio"
                / "postprocessed"
                / "studio_instrumental_mix.wav"
            ).resolve()
        )
        assert not (settings.paths.workspaces_in / WORKSPACE_SLUG / "workspace.yaml").exists()

        loaded = client.get(f"/api/workspaces/{WORKSPACE_SLUG}")
        assert loaded.status_code == 200
        loaded_album = WorkspaceSchema.model_validate(_json(loaded))
        assert [item.label for item in loaded_album.tracks[0].versions] == ["INSTRUMENTAL"]

        cleared = client.put(
            f"/api/workspaces/{WORKSPACE_SLUG}/tracks/1/final",
            json={"variant": "Instrumental", "file_id": None},
        )
        assert cleared.status_code == 200
        cleared_album = WorkspaceSchema.model_validate(_json(cleared))
        assert cleared_album.tracks[0].versions == []

        bad_variant = client.put(
            f"/api/workspaces/{WORKSPACE_SLUG}/tracks/1/final",
            json={"variant": "Unknown", "file_id": selected.id},
        )
        assert bad_variant.status_code == 422
        bad_file = client.put(
            f"/api/workspaces/{WORKSPACE_SLUG}/tracks/1/final",
            json={"variant": "Instrumental", "file_id": "missing"},
        )
        assert bad_file.status_code == 422


def test_workspace_create_stores_an_empty_workspace(tmp_path: Path) -> None:
    """Creating a workspace stores it in SQLite and rejects duplicates."""
    settings = _workspace_tree(tmp_path)
    client = _client(settings)

    response = client.post("/api/workspaces", json={"name": "Road Trip Mix"})
    assert response.status_code == 201
    created = WorkspaceSchema.model_validate(_json(response))
    assert created.slug == "road-trip-mix"
    assert created.name == "Road Trip Mix"
    assert created.tracks == []
    assert _repository(settings).exists("road-trip-mix")
    assert (settings.paths.workspaces_in / "road-trip-mix").is_dir()
    assert not (settings.paths.workspaces_in / "road-trip-mix" / "workspace.yaml").exists()
    assert client.post("/api/workspaces", json={"name": "Road Trip Mix"}).status_code == 409


def test_track_sources_round_trip_and_role_validation(tmp_path: Path) -> None:
    """Source roles can be edited and must respect provider capabilities."""
    settings = _workspace_tree(tmp_path)
    client = _client(settings)
    url = f"/api/workspaces/{WORKSPACE_SLUG}/tracks/1/sources"

    response = client.put(
        url,
        json={
            "studio": {"provider": "Tidal", "id": "584791181"},
            "atmos": {"provider": "tidal", "id": "584792237"},
            "360ra": {"provider": "amazon", "id": "B0HTGSD8FG"},
        },
    )
    assert response.status_code == 200
    updated = WorkspaceSchema.model_validate(_json(response))
    sources = updated.tracks[0].sources
    assert sources["studio"].id == "584791181"
    assert sources["360ra"].provider == "amazon"
    assert client.get(f"/api/workspaces/{WORKSPACE_SLUG}").status_code == 200

    invalid = client.put(url, json={"360ra": {"provider": "tidal", "id": "1"}})
    assert invalid.status_code == 422
    cleared = client.put(url, json={"studio": None, "atmos": None, "360ra": None})
    assert cleared.status_code == 200
    assert WorkspaceSchema.model_validate(_json(cleared)).tracks[0].sources == {}


def test_sony360ra_profiles_round_trip_and_validation(tmp_path: Path) -> None:
    """Profiles persist in SQLite, materialize 360ra.toml and validate pairs."""
    settings = _workspace_tree(tmp_path)
    client = _client(settings)
    url = f"/api/workspaces/{WORKSPACE_SLUG}/tracks/1/sources/360ra/profiles"

    layout = client.get(f"/api/workspaces/{WORKSPACE_SLUG}/tracks/1/sources/360ra/profile-layout")
    assert layout.status_code == 200
    layout_payload = cast(dict[str, object], _json(layout))
    assert layout_payload["source"] == "360ra"
    assert len(cast(list[str], layout_payload["units"])) == 12

    empty = client.get(url)
    assert empty.status_code == 200
    assert _json(empty) == {"profiles": []}

    created_response = client.post(
        url,
        json={"name": "more_vocals", "primary": ["7-8", "11-12"]},
    )
    assert created_response.status_code == 200
    created = cast(dict[str, object], _json(created_response))
    assert created["name"] == "more_vocals"
    assert created["primary"] == ["7-8", "11-12"]
    assert len(cast(list[str], created["rest"])) == 10
    profile_id = cast(int, created["id"])
    toml_path = _toml_path(settings)
    assert toml_path.is_file()
    assert 'name = "more_vocals"' in toml_path.read_text(encoding="utf-8")

    updated_response = client.put(
        f"{url}/{profile_id}",
        json={"name": "more_vocals_v2", "primary": ["7-8"]},
    )
    assert updated_response.status_code == 200
    updated = cast(dict[str, object], _json(updated_response))
    assert updated["id"] == profile_id
    assert updated["name"] == "more_vocals_v2"
    loaded = client.get(url)
    assert loaded.status_code == 200
    assert cast(dict[str, object], _json(loaded)) == {"profiles": [updated]}

    for body in (
        {"name": "bad name", "primary": ["7-8"]},
        {"name": "bad_pair", "primary": ["99-100"]},
        {"name": "duplicate", "primary": ["7-8", "7-8"]},
        {"name": "more_vocals_v2", "primary": ["1-2"]},
    ):
        assert client.post(url, json=body).status_code == 422
    assert client.put(f"{url}/999", json={"name": "x", "primary": []}).status_code == 404
    assert client.delete(f"{url}/999").status_code == 404
    assert client.post(f"{url}/999/restore").status_code == 404


def test_sony360ra_profiles_soft_delete_history_and_restore(tmp_path: Path) -> None:
    """Deleting keeps the profile in history and restoring brings it back."""
    settings = _workspace_tree(tmp_path)
    client = _client(settings)
    url = f"/api/workspaces/{WORKSPACE_SLUG}/tracks/1/sources/360ra/profiles"
    toml_path = _toml_path(settings)
    created = cast(
        dict[str, object], _json(client.post(url, json={"name": "first", "primary": []}))
    )
    profile_id = cast(int, created["id"])
    second = cast(
        dict[str, object],
        _json(client.post(url, json={"name": "fewer_vocals", "primary": ["1-2"]})),
    )
    second_id = cast(int, second["id"])
    deleted = client.delete(f"{url}/{second_id}")
    assert deleted.status_code == 200
    active = client.get(url)
    active_payload = cast(dict[str, list[dict[str, object]]], _json(active))
    assert [item["name"] for item in active_payload["profiles"]] == ["first"]
    assert "fewer_vocals" not in toml_path.read_text(encoding="utf-8")

    history = cast(dict[str, list[dict[str, object]]], _json(client.get(f"{url}/history")))[
        "profiles"
    ]
    by_id = {item["id"]: item for item in history}
    assert by_id[profile_id]["deleted_at"] is None
    archived = by_id[second_id]
    assert archived["deleted_at"] is not None
    actions = [item["action"] for item in cast(list[dict[str, object]], archived["revisions"])]
    assert actions == ["create", "delete"]

    restored = client.post(f"{url}/{second_id}/restore")
    assert restored.status_code == 200
    assert cast(dict[str, object], _json(restored))["name"] == "fewer_vocals"
    assert "fewer_vocals" in toml_path.read_text(encoding="utf-8")
    restored_history = cast(
        dict[str, list[dict[str, object]]], _json(client.get(f"{url}/history"))
    )["profiles"]
    restored_entry = next(item for item in restored_history if item["id"] == second_id)
    assert restored_entry["deleted_at"] is None


class _FakeSourceRoleOrder:
    def sort_order(self) -> dict[str, int]:
        return {"studio": 1, "atmos": 2, "360ra": 3}


class _FakeSourceCatalog:
    def providers(self) -> tuple[ProviderCapability, ...]:
        return (
            ProviderCapability(
                id="tidal",
                name="Tidal",
                available=True,
                subscription="PREMIUM",
                variants=("STANDARD", "DOLBY_ATMOS"),
                qualities=("CD", "HI_RES_96"),
            ),
            ProviderCapability(
                id="deezer",
                name="Deezer",
                available=True,
                subscription="Free",
                variants=("STANDARD",),
                qualities=("MP3_128",),
            ),
            ProviderCapability(
                id="qobuz",
                name="Qobuz",
                available=False,
                reason="login failed",
                variants=("STANDARD",),
                qualities=(),
            ),
            ProviderCapability(
                id="amazon",
                name="Amazon",
                available=True,
                subscription="UNLIMITED",
                variants=("STANDARD", "DOLBY_ATMOS", "SONY_360RA"),
                qualities=("CD", "HI_RES_96"),
            ),
        )

    def search(
        self,
        query: str,
        kind: str = "track",
        providers: tuple[str, ...] = (),
        page: int = 0,
        limit: int = 20,
    ) -> SourceSearchReport:
        del query, kind, providers, page, limit
        return SourceSearchReport(
            providers=(
                ProviderSearchStatus(
                    id="tidal",
                    status=ProviderSearchState.READY,
                    name="Tidal",
                    subscription="PREMIUM",
                    variants=("STANDARD", "DOLBY_ATMOS"),
                    qualities=("CD", "HI_RES_96"),
                ),
                ProviderSearchStatus(
                    id="deezer",
                    status=ProviderSearchState.READY,
                    name="Deezer",
                    subscription="Free",
                    variants=("STANDARD",),
                    qualities=("MP3_128",),
                ),
                ProviderSearchStatus(
                    id="qobuz",
                    status=ProviderSearchState.UNAVAILABLE,
                    reason="login failed",
                    name="Qobuz",
                    variants=("STANDARD",),
                ),
                ProviderSearchStatus(
                    id="amazon",
                    status=ProviderSearchState.UNAVAILABLE,
                    reason="timed out",
                    name="Amazon",
                    subscription="UNLIMITED",
                    variants=("STANDARD", "DOLBY_ATMOS", "SONY_360RA"),
                    qualities=("CD", "HI_RES_96"),
                ),
            ),
            results=(
                SourceSearchCandidate(
                    provider="tidal",
                    kind="track",
                    id="584791181",
                    title="Demo",
                    artists=("Artist",),
                    album="Demo",
                    album_id="584791180",
                    upc="123456789012",
                    isrc="USRC12345678",
                    track_count=1,
                    track_number=1,
                    duration_ms=175000,
                    variant="STANDARD",
                    explicit=True,
                    quality=SearchQuality(
                        format="flac",
                        sample_rate=48,
                        bit_depth=24,
                    ),
                    url="https://tidal.com/track/584791181",
                ),
                SourceSearchCandidate(
                    provider="amazon",
                    kind="track",
                    id="B0360",
                    title="Demo",
                    artists=("Artist",),
                    album="Demo",
                    album_id="B0360ALBUM",
                    track_count=1,
                    track_number=1,
                    duration_ms=175000,
                    variant="SONY_360RA",
                    url="https://music.amazon.com/tracks/B0360",
                ),
                SourceSearchCandidate(
                    provider="tidal",
                    kind="track",
                    id="584791182",
                    title="Second",
                    artists=("Artist",),
                    album="Demo",
                    album_id="584791180",
                    track_count=1,
                    track_number=2,
                    duration_ms=175000,
                    variant="STANDARD",
                    url="https://tidal.com/track/584791182",
                ),
                SourceSearchCandidate(
                    provider="deezer",
                    kind="track",
                    id="deezer-free",
                    title="Demo",
                    variant="STANDARD",
                    url="https://www.deezer.com/track/deezer-free",
                ),
            ),
        )

    def album(self, provider: str, album_id: str, variant: str) -> SourceAlbum:
        if album_id == "missing":
            msg = "album not found"
            raise SourceCatalogError(msg)
        return SourceAlbum(
            provider=provider,
            id=album_id,
            title="Demo",
            artist="Artist",
            upc="123456789012",
            year=2026,
            cover_url="https://cover/demo.jpg",
            variant=variant,
            explicit=True,
            tracks=(
                SourceAlbumTrack(
                    number=1,
                    disc=1,
                    id="584791181",
                    title="Demo",
                    artists=("Artist",),
                    duration_ms=175000,
                    isrc="USRC12345678",
                    variant=variant,
                    url="https://tidal.com/track/584791181",
                ),
            ),
        )


class _OrderedSourceCatalog(_FakeSourceCatalog):
    def search(
        self,
        query: str,
        kind: str = "track",
        providers: tuple[str, ...] = (),
        page: int = 0,
        limit: int = 20,
    ) -> SourceSearchReport:
        report = super().search(query, kind, providers, page, limit)
        return SourceSearchReport(
            providers=report.providers,
            results=tuple(reversed(report.results)),
        )


def test_source_search_keeps_provider_order_for_albums_and_sorts_tracks(
    tmp_path: Path,
) -> None:
    client = _client(_workspace_tree(tmp_path), _OrderedSourceCatalog())

    album_search = client.get(
        "/api/source-catalog/search",
        params={"query": "Demo", "providers": "tidal,amazon", "kind": "album"},
    )
    album_payload = cast(dict[str, list[dict[str, object]]], _json(album_search))
    assert [item["id"] for item in album_payload["results"]] == [
        "584791182",
        "B0360",
        "584791181",
    ]

    track_search = client.get(
        "/api/source-catalog/search",
        params={"query": "Demo", "providers": "tidal,amazon", "kind": "track"},
    )
    track_payload = cast(dict[str, list[dict[str, object]]], _json(track_search))
    assert [item["id"] for item in track_payload["results"]] == [
        "584791181",
        "B0360",
        "584791182",
    ]


def test_source_catalog_providers_reports_quality_and_role_state(tmp_path: Path) -> None:
    client = _client(_workspace_tree(tmp_path), _FakeSourceCatalog())

    response = client.get("/api/source-catalog/providers")
    assert response.status_code == 200
    payload = cast(dict[str, list[dict[str, object]]], _json(response))
    providers = payload["providers"]
    assert [item["id"] for item in providers] == ["tidal", "deezer", "qobuz", "amazon"]
    assert providers[0]["status"] == "ready"
    assert providers[1]["status"] == "unavailable"
    assert providers[1]["reason"] == "Free account: MP3_128 only"
    assert providers[2]["status"] == "unavailable"
    assert providers[2]["reason"] == "login failed"
    deezer_roles = cast(dict[str, dict[str, object]], providers[1]["roles"])
    assert deezer_roles["studio"]["available"] is False
    assert deezer_roles["atmos"]["available"] is False


def test_source_catalog_search_and_album_routes(tmp_path: Path) -> None:
    client = _client(_workspace_tree(tmp_path), _FakeSourceCatalog())

    search = client.get(
        "/api/source-catalog/search",
        params={"query": "Demo", "providers": "tidal,amazon"},
    )
    assert search.status_code == 200
    payload = cast(dict[str, list[dict[str, object]]], _json(search))
    provider_states = [
        (item["id"], item["status"], item["reason"]) for item in payload["providers"]
    ]
    assert provider_states[:2] == [
        ("tidal", "ready", ""),
        ("deezer", "unavailable", "Free account: MP3_128 only"),
    ]
    assert provider_states[2][0] == "qobuz"
    assert provider_states[2][1] == "unavailable"
    assert provider_states[3] == ("amazon", "unavailable", "timed out")
    assert len(payload["results"]) == 3
    assert [item["id"] for item in payload["results"]] == [
        "584791181",
        "B0360",
        "584791182",
    ]
    assert [item["role"] for item in payload["results"]] == ["studio", "360ra", "studio"]
    result = payload["results"][0]
    assert result["provider"] == "tidal"
    assert result["track_number"] == 1
    assert result["duration_ms"] == 175000
    assert result["upc"] == "123456789012"
    assert result["isrc"] == "USRC12345678"
    assert result["explicit"] is True
    assert result["role"] == "studio"
    quality = cast(dict[str, object], result["quality"])
    assert quality["format"] == "flac"

    album = client.get(
        "/api/source-catalog/albums/tidal/584791180",
        params={"variant": "STANDARD"},
    )
    assert album.status_code == 200
    album_payload = cast(dict[str, object], _json(album))
    assert album_payload["title"] == "Demo"
    assert album_payload["upc"] == "123456789012"
    assert album_payload["explicit"] is True
    assert album_payload["role"] == "studio"
    tracks = cast(list[dict[str, object]], album_payload["tracks"])
    assert tracks[0]["duration_ms"] == 175000
    assert tracks[0]["isrc"] == "USRC12345678"

    missing = client.get(
        "/api/source-catalog/albums/tidal/missing",
        params={"variant": "STANDARD"},
    )
    assert missing.status_code == 502


def test_source_catalog_search_rejects_invalid_parameters(tmp_path: Path) -> None:
    client = _client(_workspace_tree(tmp_path), _FakeSourceCatalog())

    assert client.get("/api/source-catalog/search", params={"query": ""}).status_code == 400
    assert (
        client.get(
            "/api/source-catalog/search",
            params={"query": "x", "kind": "playlist"},
        ).status_code
        == 400
    )
    assert (
        client.get(
            "/api/source-catalog/search",
            params={"query": "x", "limit": 101},
        ).status_code
        == 400
    )
