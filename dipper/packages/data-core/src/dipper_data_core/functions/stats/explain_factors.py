"""How much each factor moves an outcome while the others stay the same. A regression.

Ask how spend, discount and email each go with sales. With one factor it is a correlation: whether
two numbers move together. Give `time` for one row per period, so the trend and the weekly or yearly
pattern are allowed for, and two numbers that both grow don't look linked. Use `lags` when a factor
shows later, such as 1 for last week's spend. A link doesn't show a cause, and a factor left out can
make another look important. To ask what would happen at given values, use predict_outcome.
"""

import numpy as np
import pandas as pd
from scipy.special import stdtr, stdtrit

from dipper_data_core.functions.regression import Design, Fit, design, fitted, unexplained
from dipper_data_core.functions.support import SIGNIFICANCE, Vector, about, holm, many, words

RETURNS = {
    "factors": ["factor", "effect", "low", "high", "strength", "p_value", "clear"],
}
# Below this, most of a factor's movement repeats the others'.
TANGLED = 0.1


def errors_of(fit: Fit, matrix: Vector, *, in_time: bool) -> Vector:
    """How far each effect could be off, allowing for uneven rows and, in time, alike neighbors."""
    pull = np.einsum("ij,jk,ik->i", matrix, fit.inverse, matrix)
    left = fit.left if in_time else fit.left / np.clip(1 - pull, 1e-6, None)
    scores = matrix * left[:, None]
    middle = scores.T @ scores
    if in_time:
        # Newey-West: nearby periods count as partly the same evidence.
        reach = int(4 * (len(left) / 100) ** (2 / 9))
        for lag in range(1, reach + 1):
            shared = scores[lag:].T @ scores[:-lag]
            middle += (1 - lag / (reach + 1)) * (shared + shared.T)
        middle *= len(left) / max(fit.spare, 1)
    spread = np.diag(fit.inverse @ middle @ fit.inverse)
    return np.sqrt(np.clip(spread, 0, None))


def run(
    data: pd.DataFrame,
    outcome: str,
    factors: list[str],
    time: str | None = None,
    lags: dict[str, int] | None = None,
) -> dict[str, object]:
    """Measure each factor.

    Args:
        data: One row per observation, or per period with time.
        outcome: The number to explain.
        factors: What might move it. Text columns are compared with their most common value.
        time: The period, when each row is one.
        lags: How many periods later each factor shows, such as 1 for the next one.
    """
    found = design(data, outcome, factors, time, lags)
    fit = fitted(found.matrix, found.outcome)
    count = len(found.names)
    errors = errors_of(fit, found.matrix, in_time=time is not None)[:count]
    effects = fit.effects[:count]
    reach = float(stdtrit(fit.spare, 0.975)) * errors
    with np.errstate(divide="ignore", invalid="ignore"):
        t = np.nan_to_num(effects / errors, nan=0.0, posinf=np.inf, neginf=-np.inf)
    p_values = holm([float(p) for p in 2 * stdtr(fit.spare, -np.abs(t))])
    table = pd.DataFrame(
        {
            "factor": found.names,
            "effect": effects,
            "low": effects - reach,
            "high": effects + reach,
            "strength": strengths(found, fit),
            "p_value": p_values,
            "clear": [p < SIGNIFICANCE for p in p_values],
        }
    )
    size = table["strength"].abs().sort_values(ascending=False).index
    table = table.reindex(size).reset_index(drop=True)
    total = float(((found.outcome - found.outcome.mean()) ** 2).sum())
    varies = bool(np.ptp(found.outcome) > 0)
    return {
        "summary": _summary(table, words(outcome)),
        "warnings": [
            *tangled(found),
            *many(count, "factors"),
            "A link doesn't show that one causes the other.",
        ],
        "explained": 1 - float((fit.left**2).sum()) / total if varies else 0.0,
        "observations": len(found.outcome),
        "compared_with": found.usual,
        "factors": table,
    }


def strengths(found: Design, fit: Fit) -> list[float]:
    """The link from -1 to 1 between each factor and the outcome, with the rest held the same."""
    values: list[float] = []
    after = float((fit.left**2).sum())
    for index in range(len(found.names)):
        without = fitted(np.delete(found.matrix, index, axis=1), found.outcome)
        before = float((without.left**2).sum())
        share = max(0.0, 1 - after / before) if before > 0 else 0.0
        values.append(float(np.sign(fit.effects[index]) * np.sqrt(share)))
    return values


def tangled(found: Design) -> list[str]:
    """Names the factors that mostly move with the others, whose effects can't be told apart."""
    names = [
        words(name)
        for index, name in enumerate(found.names)
        if unexplained(found.factors[:, index], np.delete(found.matrix, index, axis=1)) < TANGLED
    ]
    if not names:
        return []
    said = (
        f"{', '.join(names)}: mostly moves with the other factors or the calendar, so its own "
        "effect can't be told apart well."
    )
    return [said]


def _summary(table: pd.DataFrame, outcome: str) -> str:
    clear = table[table["clear"].astype(bool)]
    if clear.empty:
        return f"No factor shows a clear link with {outcome}."
    factor = str(clear["factor"].iloc[0])
    effect = float(clear["effect"].iloc[0])
    way = "higher" if effect > 0 else "lower"
    name, _, label = factor.partition(" = ")
    when = f"{words(name)} is {label}" if label else f"{words(name)} is one higher"
    return (
        f"{len(clear)} of {len(table)} factors {'has' if len(clear) == 1 else 'have'} a clear "
        f"link. The strongest: when {when}, {outcome} is about {about(effect)} {way}."
    )
