"""Repeatable percentile bootstrap differences and the Mann-Whitney row test."""

from typing import TYPE_CHECKING

import numpy as np

from dipper_data_core.statistics.common import (
    MIN_POINTS,
    NOT_ENOUGH,
    SEED,
    SIGNIFICANCE,
    evidence,
    moved,
    numbers,
    result,
    table,
)
from dipper_data_core.statistics.ranks import mann_whitney

if TYPE_CHECKING:
    from dipper_data_core.statistics.schema import Request, Result

RESAMPLES = 2000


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
    rng = np.random.default_rng(SEED)
    draws = [
        float(rng.choice(current, len(current)).mean() - rng.choice(baseline, len(baseline)).mean())
        for _ in range(RESAMPLES)
    ]
    lower, upper = np.quantile(draws, [0.025, 0.975])
    difference = float(current.mean() - baseline.mean())
    _, p = mann_whitney(current, baseline)
    answer.strength, answer.confidence = evidence(
        "Difference in averages", difference, p, ("Clear difference", "Could be chance")
    )
    subject = f"{request.value_title} averaged" if request.value_title else "The average was"
    sure = (
        "and the difference is unlikely to be chance."
        if p < SIGNIFICANCE
        else "but the difference could be chance."
    )
    answer.verdict = (
        f"{subject} {moved(difference)}, {sure} "
        f"The real difference is likely between {moved(float(lower))} and {moved(float(upper))}."
    )
    answer.method.notes.append(
        "This treats each row as independent of the others. Values that follow a pattern over "
        "time can make a difference look surer than it is."
    )
    answer.table = table(
        [
            {
                "current_mean": float(current.mean()),
                "baseline_mean": float(baseline.mean()),
                "difference": difference,
                "lower": float(lower),
                "upper": float(upper),
            }
        ]
    )
    return answer
