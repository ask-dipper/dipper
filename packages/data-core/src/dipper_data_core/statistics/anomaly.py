"""Robust residual spread and expected ranges, after removing the trend and any seasons."""

from importlib import import_module
from typing import TYPE_CHECKING

import numpy as np

from dipper_data_core.statistics.common import (
    MIN_POINTS,
    NOT_ENOUGH,
    Vector,
    numbers,
    result,
    table,
)
from dipper_data_core.statistics.schema import Evidence
from dipper_data_core.statistics.slope import sen_residuals

if TYPE_CHECKING:
    from statsmodels.tsa.seasonal import MSTL

    from dipper_data_core.statistics.schema import Request, Result

MAD_SCALE = 1.4826
RANGE_SPREADS = 3.5
WEEK = 7


def _seasons(request: Request) -> list[int]:
    """Confirmed seasons; days keep their week, and nothing else gets a season it doesn't show."""
    if request.seasons:
        return request.seasons
    return [WEEK] if WEEK in request.candidate_seasons else []


def _residual(values: Vector, seasons: list[int]) -> Vector:
    """What is left after the robust trend and, when there are seasons, their patterns."""
    if not seasons:
        return sen_residuals(values)
    # Only a series with seasons needs the decomposition library in its sandbox.
    mstl: type[MSTL] = import_module("statsmodels.tsa.seasonal").MSTL
    fit = mstl(values, periods=seasons, stl_kwargs={"robust": True}).fit()
    return np.asarray(fit.resid, dtype=np.float64)


def anomaly(request: Request) -> Result:
    """Remove the trend, and weekly and yearly patterns when present, then measure residuals."""
    values = numbers(request.rows, request.value)
    seasons = _seasons(request)
    minimum = 3 * max(seasons) if seasons else MIN_POINTS
    answer = result(
        request,
        f"{'STL decomposition' if seasons else 'Theil-Sen trend'} and median absolute deviation",
        NOT_ENOUGH,
    )
    answer.method.settings = {
        "seasons": ",".join(map(str, seasons)) or "none",
        "minimum": minimum,
        "spread_multiplier": RANGE_SPREADS,
    }
    if len(values) < minimum:
        return answer
    residual = _residual(values, seasons)
    center = float(np.median(residual))
    expected = values - residual + center
    spread = MAD_SCALE * float(np.median(np.abs(residual - center)))
    # Perfect seasonal fixtures have zero MAD: a scale-relative tolerance avoids numerical noise.
    width = max(RANGE_SPREADS * spread, float(np.max(np.abs(values))) * 1e-8, 1e-8)
    flags = np.abs(values - expected) > width
    count = int(flags.sum())
    unit = f"{request.unit or 'period'}s"
    subject = f" for {request.value_title}" if request.value_title else ""
    answer.verdict = (
        f"{count} of {len(values)} {unit} {'was' if count == 1 else 'were'} unusual{subject}."
        if count
        else f"None of the {len(values)} {unit} were unusual{subject}."
    )
    answer.strength = Evidence(label="Share of periods that are unusual", value=count / len(values))
    answer.confidence = Evidence(label=f"{count} unusual" if count else "Nothing unusual")
    answer.method.notes.append(
        "The expected range allows for the trend"
        f"{' and the repeating weekly or yearly pattern' if seasons else ''}. "
        "It describes what is typical and is not a statistical test."
    )
    answer.table = table(
        [
            {
                "period": float(i),
                "value": float(value),
                "expected": float(expected[i]),
                "lower": float(expected[i] - width),
                "upper": float(expected[i] + width),
                "unusual": bool(flags[i]),
            }
            for i, value in enumerate(values)
        ]
    )
    return answer
