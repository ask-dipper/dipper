"""Sen's slope and seasonal Mann-Kendall scores on an equally spaced time axis."""

import ctypes
import math
import sys
from pathlib import Path
from typing import TYPE_CHECKING

import numpy as np

if TYPE_CHECKING:
    from collections.abc import Callable

    from dipper_data_core.statistics.common import Vector

# The sandbox image builds this library. Offline Python runs also work without a Rust toolchain.
_LIBRARY = Path(sys.prefix) / "lib" / "libdipper_slope.so"


def sen_slope(values: Vector, period: int) -> float:
    """Take the exact median across all pairs a whole number of seasons apart."""
    if not 0 < period < len(values):
        msg = "A slope needs at least one pair of observations."
        raise ValueError(msg)
    if _LIBRARY.is_file():
        native = ctypes.CDLL(str(_LIBRARY)).dipper_sen_slope
        native.argtypes = [ctypes.POINTER(ctypes.c_double), ctypes.c_size_t, ctypes.c_size_t]
        native.restype = ctypes.c_double
        data = (ctypes.c_double * len(values)).from_buffer_copy(values.tobytes())
        slope = float(native(data, len(data), period))
    else:
        slope = _numpy_slope(values, period)
    if not math.isfinite(slope):
        msg = "The trend slope is outside the supported numeric range."
        raise ValueError(msg)
    return slope


def sen_residuals(values: Vector) -> Vector:
    """Subtract the Theil-Sen line, using the separate medians of time and value."""
    slope = sen_slope(values, period=1)
    # The median of the equally spaced indices 0 through n - 1 is their midpoint.
    intercept = float(np.median(values)) - slope * ((len(values) - 1) / 2)
    return values - (intercept + slope * np.arange(len(values)))


def _numpy_slope(values: Vector, period: int) -> float:
    """Use one packed array of slopes, with no temporary matrices or boxed pairs."""
    lags = range(period, len(values), period)
    slopes = np.empty(sum(len(values) - lag for lag in lags), dtype=np.float64)
    start = 0
    for lag in lags:
        stop = start + len(values) - lag
        np.subtract(values[lag:], values[:-lag], out=slopes[start:stop])
        slopes[start:stop] /= lag
        start = stop
    return float(np.median(slopes, overwrite_input=True))


class _Kendall(ctypes.Structure):
    """The two doubles returned together by dipper_kendall."""

    _fields_ = [("score", ctypes.c_double), ("variance", ctypes.c_double)]
    score: float = 0.0
    variance: float = 0.0


def _scorer() -> Callable[[Vector], tuple[float, float]]:
    if not _LIBRARY.is_file():
        return _numpy_score
    native = ctypes.CDLL(str(_LIBRARY)).dipper_kendall
    native.argtypes = [ctypes.POINTER(ctypes.c_double), ctypes.c_size_t]
    native.restype = _Kendall

    def score(group: Vector) -> tuple[float, float]:
        data = (ctypes.c_double * len(group)).from_buffer_copy(group.tobytes())
        result: _Kendall = native(data, len(data))
        if not math.isfinite(result.score):
            msg = "Too many observations for a seasonal score."
            raise ValueError(msg)
        return result.score, result.variance

    return score


def seasonal_score(values: Vector, period: int) -> tuple[float, float]:
    """Pool the within-season scores and their tie-corrected null variances."""
    score = _scorer()
    scores = [score(values[offset::period]) for offset in range(period)]
    return sum(s for s, _ in scores), sum(v for _, v in scores)


def _numpy_score(values: Vector) -> tuple[float, float]:
    """Mann-Kendall score and tie-corrected null variance, without a quadratic matrix."""
    n = len(values)
    score = sum(float(np.sign(values[i + 1 :] - values[i]).sum()) for i in range(n - 1))
    _, counts = np.unique(values, return_counts=True)
    ties = float(np.sum(counts * (counts - 1) * (2 * counts + 5)))
    return score, (n * (n - 1) * (2 * n + 5) - ties) / 18
