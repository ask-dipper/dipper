"""Detrended correlation and ordinary or seasonal Mann-Kendall with Sen's slope."""

import math
from typing import TYPE_CHECKING

import numpy as np
from scipy import signal, stats

from dipper_data_core.statistics.common import (
    CAUSATION,
    MIN_POINTS,
    NOT_ENOUGH,
    SIGNIFICANCE,
    Vector,
    about,
    evidence,
    moved,
    numbers,
    result,
    table,
)

if TYPE_CHECKING:
    from dipper_data_core.statistics.schema import Request, Result


CONSTANT_TOLERANCE = 1e-10
STRONG, MODERATE = 0.7, 0.3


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
    a, b = signal.detrend(a), signal.detrend(b)
    if request.lag > 0:
        a, b = a[: -request.lag], b[request.lag :]
    elif request.lag < 0:
        a, b = a[-request.lag :], b[: request.lag]
    answer.method.points = len(a)
    if np.ptp(a) < CONSTANT_TOLERANCE or np.ptp(b) < CONSTANT_TOLERANCE:
        answer.verdict = "One of these doesn't change over the period, so there is no link to find."
        return answer
    test = stats.spearmanr(a, b)
    rho, p = float(test.statistic), float(test.pvalue)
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


def _score(values: Vector) -> tuple[float, float]:
    """Mann-Kendall score and tie-corrected null variance, without a quadratic matrix."""
    n = len(values)
    score = sum(float(np.sign(values[i + 1 :] - values[i]).sum()) for i in range(n - 1))
    _, counts = np.unique(values, return_counts=True)
    ties = float(np.sum(counts * (counts - 1) * (2 * counts + 5)))
    return score, (n * (n - 1) * (2 * n + 5) - ties) / 18


def _seasonal(values: Vector, period: int) -> tuple[float, float]:
    """Pool scores and within-season pair slopes; slope remains per observation period."""
    scores = [_score(values[offset::period]) for offset in range(period)]
    score, variance = (sum(pair[i] for pair in scores) for i in (0, 1))
    z = (score - np.sign(score)) / math.sqrt(variance) if variance else 0.0
    slopes = [
        (float(values[j]) - float(values[i])) / (j - i)
        for i in range(len(values))
        for j in range(i + period, len(values), period)
    ]
    return float(np.median(slopes)), float(2 * stats.norm.sf(abs(z)))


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
        slope = float(stats.theilslopes(values).slope)
        p = (
            1.0
            if np.ptp(values) == 0
            else float(stats.kendalltau(np.arange(len(values)), values).pvalue)
        )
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
