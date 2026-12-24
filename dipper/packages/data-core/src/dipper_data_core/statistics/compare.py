"""Repeatable percentile bootstrap differences and the Mann-Whitney row test."""

from typing import TYPE_CHECKING

import numpy as np

from dipper_data_core.statistics.common import (
    MIN_POINTS,
    NOT_ENOUGH,
    SEED,
    SIGNIFICANCE,
    moved,
    numbers,
    result,
    table,
)
from dipper_data_core.statistics.ranks import mann_whitney
from dipper_data_core.statistics.schema import Evidence

if TYPE_CHECKING:
    from dipper_data_core.statistics.schema import Request, Result, Table

RESAMPLES = 2000
HALF = 0.5
MEASURE = "Difference in averages"


def _certainty(difference: float, larger: float, p: float) -> tuple[str, str]:
    """How sure the rank test is of the difference in averages, as a label and in the verdict.

    `larger` is the share of pairs in which the current value is the larger one.
    """
    if p >= SIGNIFICANCE:
        return "Could be chance", "but the difference could be chance."
    if difference * (larger - HALF) > 0:
        return "Clear difference", "and the difference is unlikely to be chance."
    return "Measures disagree", (
        f"but its values tended to be {'higher' if larger > HALF else 'lower'}, so the two "
        "measures disagree. A few very large or very small values can cause this."
    )


def _averages(current: float, baseline: float, interval: tuple[float, float]) -> Table:
    lower, upper = interval
    return table(
        [
            {
                "current_mean": current,
                "baseline_mean": baseline,
                "difference": current - baseline,
                "lower": lower,
                "upper": upper,
            }
        ]
    )


def compare(request: Request) -> Result:
    """Compare means; sampling observations with replacement preserves both group sizes."""
    current = numbers(request.rows, request.value)
    baseline = numbers(request.baseline, request.value)
    answer = result(request, "Bootstrap mean difference and Mann-Whitney U", NOT_ENOUGH)
    answer.method.settings = {
        "resamples": RESAMPLES,
        "seed": SEED,
        "interval": 0.95,
        "baseline_points": len(baseline),
    }
    if min(len(current), len(baseline)) < MIN_POINTS:
        return answer
    subject = f"{request.value_title} averaged" if request.value_title else "The average was"
    if np.ptp(np.concatenate((current, baseline))) == 0:
        answer.strength = Evidence(label=MEASURE, value=0)
        answer.confidence = Evidence(label="No difference", p_value=1)
        answer.verdict = f"{subject} the same in both, because every value is the same."
        same = float(current[0])
        answer.table = _averages(same, same, (0, 0))
        return answer
    rng = np.random.default_rng(SEED)
    draws = [
        float(rng.choice(current, len(current)).mean() - rng.choice(baseline, len(baseline)).mean())
        for _ in range(RESAMPLES)
    ]
    lower, upper = np.quantile(draws, [0.025, 0.975])
    difference = float(current.mean() - baseline.mean())
    u, p = mann_whitney(current, baseline)
    label, sure = _certainty(difference, u / (len(current) * len(baseline)), p)
    answer.strength = Evidence(label=MEASURE, value=difference)
    answer.confidence = Evidence(label=label, p_value=p)
    answer.verdict = (
        f"{subject} {moved(difference)}, {sure} "
        f"The real difference is likely between {moved(float(lower))} and {moved(float(upper))}."
    )
    answer.method.notes.append(
        "This treats each row as independent of the others. Values that follow a pattern over "
        "time can make a difference look surer than it is."
    )
    answer.table = _averages(
        float(current.mean()), float(baseline.mean()), (float(lower), float(upper))
    )
    return answer
