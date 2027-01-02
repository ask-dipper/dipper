"""What an outcome would be at the values you give, with a range. A what-if, not a forecast.

Ask what sales would be at $20k of spend and 15% off. It fits the outcome to the factors, then says
how far off it is on data it hasn't seen, beside always guessing the average, and warns when a
scenario goes past anything in the data. With `time`, a scenario is for the period after the last.
To learn how much each factor matters, use explain_factors.
"""

import numpy as np
import pandas as pd
from scipy.special import stdtrit

from dipper_data_core.functions.regression import Design, design, fitted
from dipper_data_core.functions.support import (
    InputProblemError,
    Records,
    Vector,
    signed,
    words,
)

RETURNS = {"scenarios": ["predicted", "low", "high", "beyond_the_data"]}
SEED = 32
FOLDS = 5
# Nine in ten outcomes should land in the range.
RANGE = 0.95


def missed(found: Design, *, in_time: bool) -> tuple[float, float]:
    """The usual miss on rows left out of the fit, and that of guessing the average instead."""
    rows = np.arange(len(found.outcome))
    if in_time:
        # Only the past can predict the future, so the last fifth is the test.
        parts = [rows[-(len(rows) // FOLDS) :]]
    else:
        parts = np.array_split(np.random.default_rng(SEED).permutation(rows), FOLDS)
    model: list[Vector] = []
    average: list[Vector] = []
    for part in parts:
        train = np.setdiff1d(rows, part)
        fit = fitted(found.matrix[train], found.outcome[train])
        model.append(np.abs(found.outcome[part] - found.matrix[part] @ fit.effects))
        average.append(np.abs(found.outcome[part] - found.outcome[train].mean()))
    return float(np.concatenate(model).mean()), float(np.concatenate(average).mean())


def placed(
    found: Design, factors: list[str], scenario: dict[str, float | str | bool], *, in_time: bool
) -> tuple[Vector, list[str]]:
    """A scenario as a row of the design, and the factors it takes past the data."""
    missing = [name for name in factors if name not in scenario]
    unknown = [name for name in scenario if name not in factors]
    if missing or unknown:
        msg = f"Each scenario needs a value for each factor: {', '.join(factors)}."
        raise InputProblemError(msg)
    row = np.zeros(len(found.names))
    beyond: list[str] = []
    for factor in factors:
        value = scenario[factor]
        if factor in found.usual:
            if str(value) != found.usual[factor]:
                if f"{factor} = {value}" not in found.names:
                    msg = f"{factor} is never {value} in the data, so there is nothing to go on."
                    raise InputProblemError(msg)
                row[found.names.index(f"{factor} = {value}")] = 1
            continue
        if not isinstance(value, int | float):
            msg = f"{factor} takes a number."
            raise InputProblemError(msg)
        index = found.names.index(factor)
        row[index] = value
        seen = found.factors[:, index]
        if not float(seen.min()) <= value <= float(seen.max()):
            beyond.append(
                f"{words(factor)} ({signed(float(seen.min()))} to {signed(float(seen.max()))})"
            )
    # An average day of the week or month, and with time, one step on along the trend.
    allowed = found.allowed.mean(axis=0)
    if in_time:
        allowed[1] = 2 * found.allowed[-1, 1] - found.allowed[-2, 1]
    return np.concatenate([row, allowed]), beyond


def run(
    data: pd.DataFrame,
    outcome: str,
    factors: list[str],
    scenarios: list[dict[str, float | str | bool]],
    time: str | None = None,
) -> dict[str, object]:
    """Predict each scenario.

    Args:
        data: One row per observation, or per period with time.
        outcome: The number to predict.
        factors: What it depends on.
        scenarios: The values to try, one for every factor in each.
        time: The period, when each row is one.
    """
    if not scenarios:
        msg = "Give at least one scenario."
        raise InputProblemError(msg)
    in_time = time is not None
    found = design(data, outcome, factors, time)
    fit = fitted(found.matrix, found.outcome)
    noise = float((fit.left**2).sum()) / fit.spare
    lines: Records = []
    past: dict[str, None] = {}
    for scenario in scenarios:
        row, beyond = placed(found, factors, scenario, in_time=in_time)
        predicted = float(row @ fit.effects)
        reach = float(stdtrit(fit.spare, RANGE) * np.sqrt(noise * (1 + row @ fit.inverse @ row)))
        past |= dict.fromkeys(beyond)
        lines.append(
            {
                **scenario,
                "predicted": predicted,
                "low": predicted - reach,
                "high": predicted + reach,
                "beyond_the_data": bool(beyond),
            }
        )
    miss, guess = missed(found, in_time=in_time)
    warnings: list[str] = []
    if past:
        warnings.append(
            f"A scenario goes past what the data covers: {', '.join(past)}. "
            "The real answer could be well outside the range."
        )
    if miss >= guess:
        warnings.append(
            "On data it hadn't seen, this did no better than guessing the average. "
            "Don't rely on it."
        )
    table = pd.DataFrame(lines)
    middle, low, high = (float(table[name].iloc[0]) for name in ("predicted", "low", "high"))
    return {
        "summary": f"{words(outcome).capitalize()} would be about {signed(middle)}, "
        f"likely between {signed(low)} and {signed(high)}.",
        "warnings": warnings,
        "usual_miss": miss,
        "miss_when_guessing_the_average": guess,
        "observations": len(found.outcome),
        "scenarios": table,
    }
