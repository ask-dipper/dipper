"""Conservative repeatable season detection on detrended data."""

from typing import TYPE_CHECKING

import numpy as np
import scipy

from dipper_data_core.statistics.common import numbers

if TYPE_CHECKING:
    from dipper_data_core.statistics.common import Vector
    from dipper_data_core.statistics.schema import Request

# Rounding leaves a straight line's residuals at a few 1e-15 of its largest value.
FLAT_SHARE = 1e-12
FLAT_FLOOR = 1e-10
MIN_SEASONS = 3
MIN_CORRELATION = 0.5


def detrend(values: Vector) -> Vector:
    """Fit one line with SciPy's least squares, without loading the signal package."""
    # Match signal.detrend's scaled time axis and single-column solve: even a small
    # rounding change to the residuals can reorder tied observations in a correlation.
    n = len(values)
    design = np.ones((n, 2))
    design[:, 0] = np.arange(1, n + 1, dtype=np.float64) / n
    coefficients = scipy.linalg.lstsq(design, values[:, None])[0]
    return values - (design @ coefficients)[:, 0]


def is_flat(residual: Vector, values: Vector) -> bool:
    """Whether what is left of the values without their trend is only rounding error."""
    largest = float(np.max(np.abs(values)))
    return float(np.ptp(residual)) < max(FLAT_FLOOR, FLAT_SHARE * largest)


def with_seasons(request: Request) -> Request:
    """Honor explicit seasons; otherwise require three repetitions and strong lag correlation."""
    if request.seasons or request.method not in {"trend", "anomaly"}:
        return request
    candidates = [
        period for period in request.candidate_seasons if len(request.rows) >= MIN_SEASONS * period
    ]
    if not candidates:
        return request
    values = numbers(request.rows, request.value)
    residual = detrend(values)
    if is_flat(residual, values):
        return request
    seasons: list[int] = []
    for period in candidates:
        a, b = residual[:-period], residual[period:]
        if float(a.std()) == 0 or float(b.std()) == 0:
            continue
        correlation = float(np.corrcoef(a, b)[0, 1])
        if correlation >= MIN_CORRELATION:
            seasons.append(period)
    return request.model_copy(update={"seasons": seasons})
