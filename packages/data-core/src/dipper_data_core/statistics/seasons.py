"""Conservative repeatable season detection on detrended data."""

from typing import TYPE_CHECKING

import numpy as np
import scipy

from dipper_data_core.statistics.common import numbers

if TYPE_CHECKING:
    from dipper_data_core.statistics.common import Vector
    from dipper_data_core.statistics.schema import Request

CONSTANT_TOLERANCE = 1e-8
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


def with_seasons(request: Request) -> Request:
    """Honor explicit seasons; otherwise require three repetitions and strong lag correlation."""
    if request.seasons or request.method not in {"trend", "anomaly"}:
        return request
    candidates = [
        period for period in request.candidate_seasons if len(request.rows) >= MIN_SEASONS * period
    ]
    if not candidates:
        return request
    residual = detrend(numbers(request.rows, request.value))
    if float(np.ptp(residual)) < CONSTANT_TOLERANCE:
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
