"""Conservative repeatable season detection on detrended data."""

from typing import TYPE_CHECKING

import numpy as np
import scipy

from dipper_data_core.statistics.common import numbers

if TYPE_CHECKING:
    from dipper_data_core.statistics.schema import Request

CONSTANT_TOLERANCE = 1e-8
MIN_SEASONS = 3
MIN_CORRELATION = 0.5


def with_seasons(request: Request) -> Request:
    """Honor explicit seasons; otherwise require three repetitions and strong lag correlation."""
    if request.seasons or request.method not in {"trend", "anomaly"}:
        return request
    candidates = [
        period for period in request.candidate_seasons if len(request.rows) >= MIN_SEASONS * period
    ]
    if not candidates:
        return request
    # SciPy imports signal on first use. A short history needs no trend removal here.
    residual = scipy.signal.detrend(numbers(request.rows, request.value))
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
