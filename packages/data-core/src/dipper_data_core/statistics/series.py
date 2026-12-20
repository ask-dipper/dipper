"""Detrended correlation and ordinary or seasonal Mann-Kendall with Sen's slope."""

import math
from typing import TYPE_CHECKING

import numpy as np
import scipy

from dipper_data_core.statistics.common import (
    CAUSATION,
    MIN_POINTS,
    NOT_ENOUGH,
    SIGNIFICANCE,
    Vector,
    about,
    evidence,
    moved,
    normal_p_value,
    numbers,
    result,
    table,
)
from dipper_data_core.statistics.ranks import spearman
from dipper_data_core.statistics.seasons import detrend
from dipper_data_core.statistics.slope import seasonal_score, sen_slope

if TYPE_CHECKING:
    from dipper_data_core.statistics.schema import Request, Result


CONSTANT_TOLERANCE = 1e-10
STRONG, MODERATE = 0.7, 0.3
EXACT_LIMIT = 33


def correlate(request: Request) -> Result:
    """Correlate aligned residuals after removing a linear trend from each series."""
    a, b = numbers(request.rows, request.value), numbers(request.rows, request.other)
    answer = result(request, "Detrended Spearman rank correlation", NOT_ENOUGH)
    answer.warnings.append(CAUSATION)
    answer.method.notes.append(
        "The overall trend is removed from both first, so two things that both grow over time "
        "don't look linked."
    )
    answer.method.settings = {"lag": request.lag, "detrend": "linear", "minimum": MIN_POINTS}
    if len(a) - abs(request.lag) < MIN_POINTS:
        return answer
    a, b = detrend(a), detrend(b)
    if request.lag > 0:
        a, b = a[: -request.lag], b[request.lag :]
    elif request.lag < 0:
        a, b = a[-request.lag :], b[: request.lag]
    answer.method.points = len(a)
    if np.ptp(a) < CONSTANT_TOLERANCE or np.ptp(b) < CONSTANT_TOLERANCE:
        answer.verdict = "One of these doesn't change over the period, so there is no link to find."
        return answer
    rho, p = spearman(a, b)
    size = "strong" if abs(rho) >= STRONG else "moderate" if abs(rho) >= MODERATE else "weak"
    answer.strength, answer.confidence = evidence(
        "Spearman correlation", rho, p, (f"{size.capitalize()} link", "No clear link")
    )
    answer.verdict = _linked(request, rho, size) if p < SIGNIFICANCE else _unlinked(request)
    answer.table = table(
        [{"x_residual": float(x), "y_residual": float(y)} for x, y in zip(a, b, strict=True)]
    )
    return answer


def _pair(request: Request) -> str:
    titles = request.value_title, request.other_title
    return " and ".join(titles) if all(titles) else "The two measures"


def _later(request: Request) -> str:
    """Says which way a lag shifts the second series."""
    if request.lag == 0:
        return ""
    count = abs(request.lag)
    unit = request.unit or "period"
    when = "later" if request.lag > 0 else "earlier"
    return (
        f" {request.other_title or 'The second'} is taken"
        f" {count} {unit}{'' if count == 1 else 's'} {when}."
    )


def _linked(request: Request, rho: float, size: str) -> str:
    way = "together" if rho > 0 else "in opposite directions"
    return f"{_pair(request)} tend to move {way}, and the link is {size}.{_later(request)}"


def _unlinked(request: Request) -> str:
    return f"{_pair(request)} show no clear link.{_later(request)}"


def _seasonal(values: Vector, period: int) -> tuple[float, float]:
    """Pool scores and within-season pair slopes; slope remains per observation period."""
    score, variance = seasonal_score(values, period)
    z = (score - np.sign(score)) / math.sqrt(variance) if variance else 0.0
    return sen_slope(values, period), normal_p_value(float(z))


def _trend_p_value(values: Vector) -> float:
    """Use the same pair counter as seasonal trends, without continuity correction."""
    score, variance = seasonal_score(values, 1)
    if variance == 0:
        return 1.0
    # SciPy selects an exact test for short untied samples and for untied samples
    # with at most one pair out of order. Each reversed pair changes the score by two.
    n = len(values)
    pairs = n * (n - 1) // 2
    reversals = (pairs - abs(score)) / 2
    if (n <= EXACT_LIMIT or reversals <= 1) and len(np.unique(values)) == n:
        return float(scipy.stats.kendalltau(np.arange(n), values).pvalue)
    return normal_p_value(score / math.sqrt(variance))


def trend(request: Request) -> Result:
    """Require eight periods, or three full seasons, before giving a trend verdict."""
    values = numbers(request.rows, request.value)
    period = max(request.seasons, default=1)
    minimum = max(MIN_POINTS, 3 * period)
    answer = result(
        request,
        "Seasonal Mann-Kendall and Sen's slope" if period > 1 else "Mann-Kendall and Sen's slope",
        NOT_ENOUGH,
    )
    answer.method.settings = {"season": period, "minimum": minimum, "slope_unit": "per period"}
    if len(values) < minimum:
        return answer
    if period > 1:
        slope, p = _seasonal(values, period)
    else:
        slope = sen_slope(values, period)
        p = _trend_p_value(values)
    answer.strength, answer.confidence = evidence(
        "Typical change per period", slope, p, ("Clear trend", "No clear trend")
    )
    if slope == 0:
        answer.confidence.label = "No clear trend"
    answer.verdict = _direction(request, slope, clear=p < SIGNIFICANCE)
    answer.table = table(
        [{"period": float(i), "value": float(value)} for i, value in enumerate(values)]
    )
    return answer


def _direction(request: Request, slope: float, *, clear: bool) -> str:
    subject = request.value_title or "This"
    unit = request.unit or "period"
    if slope == 0:
        return f"{subject} showed no clear trend."
    if not clear:
        return (
            f"{subject} showed no clear trend. "
            f"The typical change was {moved(slope)} per {unit}, which could be chance."
        )
    return f"{subject} {'grew' if slope > 0 else 'fell'} by about {about(slope)} per {unit}."
