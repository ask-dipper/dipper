"""Conservative repeatable season detection on detrended data."""

from typing import TYPE_CHECKING

import numpy as np
from scipy.signal import detrend

from dipper_data_core.statistics.common import numbers

if TYPE_CHECKING:
    from dipper_data_core.statistics.schema import Request

MIN_OBSERVATIONS = 2
CONSTANT_TOLERANCE = 1e-8
MIN_SEASONS = 3
MIN_CORRELATION = 0.5


def with_seasons(request: Request) -> Request:
    """Honor explicit seasons; otherwise require three repetitions and strong lag correlation."""
    if request.seasons or request.method not in {"trend", "anomaly"}:
        return request
    values = numbers(request.rows, request.value)
    if len(values) < MIN_OBSERVATIONS:
        return request
    residual = detrend(values)
    if float(np.ptp(residual)) < CONSTANT_TOLERANCE:
        return request
    seasons: list[int] = []
    for period in request.candidate_seasons:
        if len(values) < MIN_SEASONS * period:
            continue
        a, b = residual[:-period], residual[period:]
        if float(a.std()) == 0 or float(b.std()) == 0:
            continue
        correlation = float(np.corrcoef(a, b)[0, 1])
        if correlation >= MIN_CORRELATION:
            seasons.append(period)
    return request.model_copy(update={"seasons": seasons})
