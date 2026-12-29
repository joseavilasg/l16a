"""Compute temporary audio subtractions with ffmpeg and numpy."""

from __future__ import annotations

import hashlib
import json
import shutil
import struct
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Protocol, cast

import numpy as np
from numpy.typing import NDArray

from l16a.application.ports.audio_subtractor import SubtractionAudio
from l16a.domain.subtraction import SubtractionExpression, SubtractionTermError

CHANNEL_SEPARATOR: Final = "::ch"
FFPROBE: Final = "ffprobe"
FFMPEG: Final = "ffmpeg"
FLOAT_WAV_FORMAT: Final = 3
BYTES_PER_FLOAT: Final = 4
STEREO_NDIM: Final = 2


class SourceResolver(Protocol):
    """Resolve catalog file ids to local audio paths."""

    def resolve_file(self, file_id: str) -> Path:
        """Return the path for `file_id`."""
        ...


@dataclass(frozen=True, slots=True)
class _ResolvedTerm:
    key: str
    path: Path
    channel: int | None
    sign: int
    identity: tuple[str, int, int, int | None]


class FfmpegAudioSubtractor:
    """Decode terms to float PCM, sum them and cache the resulting WAV files."""

    def __init__(self, catalog: SourceResolver, cache_dir: Path | None = None) -> None:
        """Store the catalog resolver and the optional cache folder."""
        self._catalog = catalog
        self._cache_dir = (
            cache_dir
            if cache_dir is not None
            else Path(tempfile.gettempdir()) / "l16a-subtractions"
        )
        self._cache: dict[str, SubtractionAudio] = {}
        self._cache_dir.mkdir(parents=True, exist_ok=True)

    def compute(self, expression: SubtractionExpression) -> SubtractionAudio:
        """Return the cached or newly computed float WAV for `expression`."""
        terms = self._resolve_terms(expression)
        cache_key = self._cache_key(terms)
        cached = self._cache.get(cache_key)
        if cached is not None and cached.path.is_file():
            return cached
        result = self._render(terms, cache_key)
        self._cache[cache_key] = result
        return result

    def audio_path(self, result_id: str) -> Path:
        """Return the file path for a result computed in this process."""
        result = self._cache.get(result_id)
        if result is None or not result.path.is_file():
            msg = "subtraction result not found"
            raise FileNotFoundError(msg)
        return result.path

    def _resolve_terms(self, expression: SubtractionExpression) -> list[_ResolvedTerm]:
        terms: list[_ResolvedTerm] = []
        for sign, group in ((1, expression.add), (-1, expression.subtract)):
            for raw_id in group:
                base_id, channel = _split_channel_term(raw_id)
                try:
                    path = self._catalog.resolve_file(base_id)
                except FileNotFoundError as error:
                    raise SubtractionTermError(raw_id, str(error), missing=True) from error
                except (OSError, ValueError) as error:
                    raise SubtractionTermError(raw_id, str(error)) from error
                if not path.is_file():
                    msg = f"audio file not found: {path.name}"
                    raise SubtractionTermError(raw_id, msg, missing=True)
                stat = path.stat()
                identity = (str(path), stat.st_size, stat.st_mtime_ns, channel)
                terms.append(
                    _ResolvedTerm(
                        key=raw_id,
                        path=path,
                        channel=channel,
                        sign=sign,
                        identity=identity,
                    )
                )
        return terms

    def _cache_key(self, terms: list[_ResolvedTerm]) -> str:
        payload = {
            "terms": [
                {
                    "identity": term.identity,
                    "sign": term.sign,
                }
                for term in sorted(terms, key=lambda item: (item.sign, item.key))
            ]
        }
        raw = json.dumps(payload, sort_keys=True, default=str).encode("utf-8")
        return hashlib.sha256(raw).hexdigest()[:32]

    def _render(self, terms: list[_ResolvedTerm], cache_key: str) -> SubtractionAudio:
        target_rate, target_channels, prepared = _prepare_terms(terms)
        decoded, max_frames = _decode_terms(prepared, target_rate)
        mix = _mix_terms(decoded, max_frames, target_channels)
        output = self._cache_dir / f"{cache_key}.wav"
        _write_float_wav(output, mix.astype(np.float32), target_rate)
        return SubtractionAudio(
            id=cache_key,
            duration_seconds=max_frames / target_rate,
            sample_rate=target_rate,
            channels=target_channels,
            path=output,
        )


@dataclass(frozen=True, slots=True)
class _Probe:
    sample_rate: int
    channels: int


def _probe_term(term: _ResolvedTerm) -> _Probe:
    try:
        return _probe_audio(term.path)
    except ValueError as error:
        raise SubtractionTermError(term.key, str(error)) from error


def _prepare_terms(
    terms: list[_ResolvedTerm],
) -> tuple[int, int, list[tuple[_ResolvedTerm, _Probe]]]:
    prepared = [(term, _probe_term(term)) for term in terms]
    target_rate = max(probe.sample_rate for _, probe in prepared)
    target_channels = max(
        1 if term.channel is not None else probe.channels for term, probe in prepared
    )
    return target_rate, target_channels, prepared


def _decode_terms(
    prepared: list[tuple[_ResolvedTerm, _Probe]],
    target_rate: int,
) -> tuple[list[tuple[_ResolvedTerm, NDArray[np.float32]]], int]:
    decoded = [(term, _decode_term(term, probe, target_rate)) for term, probe in prepared]
    max_frames = max((int(array.shape[0]) for _, array in decoded), default=0)
    if max_frames <= 0:
        msg = "subtraction produced no audio"
        raise ValueError(msg)
    return decoded, max_frames


def _decode_term(
    term: _ResolvedTerm,
    probe: _Probe,
    target_rate: int,
) -> NDArray[np.float32]:
    try:
        array = _decode_audio(term.path, target_rate)
    except ValueError as error:
        raise SubtractionTermError(term.key, str(error)) from error
    if term.channel is None:
        return array
    return _extract_channel(term, array, probe.channels)


def _extract_channel(
    term: _ResolvedTerm,
    array: NDArray[np.float32],
    source_channels: int,
) -> NDArray[np.float32]:
    channel = term.channel
    if channel is None or channel < 1 or channel > source_channels:
        msg = f"channel {channel} not found in {term.path.name}"
        raise SubtractionTermError(term.key, msg)
    return array[:, channel - 1 : channel]


def _mix_terms(
    decoded: list[tuple[_ResolvedTerm, NDArray[np.float32]]],
    max_frames: int,
    target_channels: int,
) -> NDArray[np.float64]:
    mix = np.zeros((max_frames, target_channels), dtype=np.float64)
    for term, array in decoded:
        frames = min(max_frames, int(array.shape[0]))
        width = min(target_channels, int(array.shape[1]))
        if frames > 0 and width > 0:
            mix[:frames, :width] += float(term.sign) * array[:frames, :width].astype(np.float64)
    return mix


def _split_channel_term(term_id: str) -> tuple[str, int | None]:
    index = term_id.rfind(CHANNEL_SEPARATOR)
    if index < 0:
        return term_id, None
    suffix = term_id[index + len(CHANNEL_SEPARATOR) :]
    if not suffix.isdigit():
        return term_id, None
    channel = int(suffix)
    if channel < 1:
        return term_id, None
    return term_id[:index], channel


def _probe_audio(path: Path) -> _Probe:
    if shutil.which(FFPROBE) is None:
        msg = "ffprobe is not installed"
        raise ValueError(msg)
    completed = subprocess.run(  # noqa: S603
        [
            FFPROBE,
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=sample_rate,channels",
            "-of",
            "json",
            str(path),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if completed.returncode != 0:
        msg = f"could not probe audio: {path.name}: {completed.stderr.strip()}"
        raise ValueError(msg)
    try:
        payload = cast(object, json.loads(completed.stdout))
    except json.JSONDecodeError as error:
        msg = f"could not probe audio: {path.name}"
        raise ValueError(msg) from error
    streams = cast(dict[str, object], payload).get("streams")
    if not isinstance(streams, list) or not streams:
        msg = f"no audio stream found in {path.name}"
        raise ValueError(msg)
    stream = cast(dict[str, object], cast(list[object], streams)[0])
    sample_rate = _positive_int(stream.get("sample_rate"))
    channels = _positive_int(stream.get("channels"))
    if sample_rate is None or channels is None:
        msg = f"could not read audio metadata from {path.name}"
        raise ValueError(msg)
    return _Probe(sample_rate=sample_rate, channels=channels)


def _positive_int(value: object) -> int | None:
    if isinstance(value, int) and value > 0:
        return value
    if isinstance(value, str) and value.isdigit():
        parsed = int(value)
        return parsed if parsed > 0 else None
    return None


def _decode_audio(path: Path, sample_rate: int) -> NDArray[np.float32]:
    if shutil.which(FFMPEG) is None:
        msg = "ffmpeg is not installed"
        raise ValueError(msg)
    probe = _probe_audio(path)
    completed = subprocess.run(  # noqa: S603
        [
            FFMPEG,
            "-v",
            "error",
            "-i",
            str(path),
            "-map",
            "0:a:0",
            "-f",
            "f32le",
            "-acodec",
            "pcm_f32le",
            "-ar",
            str(sample_rate),
            "-",
        ],
        capture_output=True,
        check=False,
    )
    if completed.returncode != 0:
        error = completed.stderr.decode("utf-8", errors="replace").strip()
        msg = f"could not decode audio: {path.name}: {error}"
        raise ValueError(msg)
    raw = np.frombuffer(completed.stdout, dtype="<f4")
    usable = (raw.size // probe.channels) * probe.channels
    return raw[:usable].reshape(-1, probe.channels).astype(np.float32, copy=False)


def _write_float_wav(path: Path, samples: NDArray[np.float32], sample_rate: int) -> None:
    channels = int(samples.shape[1]) if samples.ndim == STEREO_NDIM else 1
    data = samples.astype("<f4", copy=False).tobytes()
    block_align = channels * BYTES_PER_FLOAT
    byte_rate = sample_rate * block_align
    fmt_chunk = _pack(
        "<4sIHHIIHH",
        b"fmt ",
        16,
        FLOAT_WAV_FORMAT,
        channels,
        sample_rate,
        byte_rate,
        block_align,
        32,
    )
    frames = len(data) // block_align
    fact_chunk = _pack("<4sII", b"fact", 4, frames)
    data_chunk_header = _pack("<4sI", b"data", len(data))
    riff_size = 4 + len(fmt_chunk) + len(fact_chunk) + len(data_chunk_header) + len(data)
    payload = b"".join(
        [
            _pack("<4sI4s", b"RIFF", riff_size, b"WAVE"),
            fmt_chunk,
            fact_chunk,
            data_chunk_header,
            data,
        ]
    )
    temporary = path.with_suffix(".tmp")
    temporary.write_bytes(payload)
    temporary.replace(path)


def _pack(format_string: str, *values: object) -> bytes:
    return struct.pack(format_string, *values)
