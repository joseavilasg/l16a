"""Tests for the render specification."""

from pathlib import Path

import pytest

from l16a.domain.render import RenderSpec


def _spec(tmp_path: Path, **overrides: object) -> RenderSpec:
    values: dict[str, object] = {
        "image": tmp_path / "cover.png",
        "audio": tmp_path / "audio.wav",
        "output": tmp_path / "video.mp4",
    }
    values.update(overrides)
    return RenderSpec(**values)  # type: ignore[arg-type]


def test_the_default_target_is_minus_fourteen_lufs(tmp_path: Path) -> None:
    """The defaults match the loudness the corpus was rendered at."""
    spec = _spec(tmp_path)

    assert spec.target_lufs == -14.0
    assert spec.true_peak_db == -1.0
    assert spec.gain_db is None


def test_a_positive_loudness_target_is_rejected(tmp_path: Path) -> None:
    """A target above full scale would clip by construction."""
    with pytest.raises(ValueError, match="target_lufs"):
        _spec(tmp_path, target_lufs=2.0)


def test_a_positive_true_peak_is_rejected(tmp_path: Path) -> None:
    """The limiter ceiling cannot sit above full scale."""
    with pytest.raises(ValueError, match="true_peak_db"):
        _spec(tmp_path, true_peak_db=0.5)


def test_the_output_must_be_an_mp4(tmp_path: Path) -> None:
    """The renderer writes the container the upload expects."""
    with pytest.raises(ValueError, match="mp4"):
        _spec(tmp_path, output=tmp_path / "video.mkv")
