"""Sen's slope for ordinary and seasonal trends on an equally spaced time axis."""

import ctypes
import math
import sys
from pathlib import Path
from typing import TYPE_CHECKING

import numpy as np

if TYPE_CHECKING:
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
