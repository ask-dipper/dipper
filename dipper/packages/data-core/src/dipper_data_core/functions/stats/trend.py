"""Whether a number is really growing or shrinking over time, and by how much a period.

Give one row per period, or one per period and group with `by`, to check many products or channels
at once. A weekly or yearly pattern is found and allowed for, so a busy season isn't read as growth.
The change is Sen's slope, which one odd period can't move much, and the test is Mann-Kendall.
"""

import math

import numpy as np
import pandas as pd
from scipy.special import ndtr

from dipper_data_core.functions.series import MIN_SEASONS, seasons_in, split
from dipper_data_core.functions.support import (
    FEWEST,
    SIGNIFICANCE,
    Records,
    Vector,
    about,
    holm,
    many,
    words,
)

RETURNS = {
    "trends": ["group", "direction", "change_per_period", "p_value", "periods", "season_length"]
}


def slope_of(values: Vector, season: int) -> float:
    """The middle of the slopes between every two periods a whole number of seasons apart."""
    lags = range(season, len(values), season)
    return float(np.median(np.concatenate([(values[lag:] - values[:-lag]) / lag for lag in lags])))


def p_value_of(values: Vector, season: int) -> float:
    """Mann-Kendall within each part of the season, added up, with ties allowed for."""
    score = variance = 0.0
    for start in range(season):
        part = values[start::season]
        n = len(part)
        for i in range(n - 1):
            later: Vector = np.sign(part[i + 1 :] - part[i])
            score += float(later.sum())
        ties = pd.Series(part).value_counts().to_numpy(dtype=np.float64)
        tied = float((ties * (ties - 1) * (2 * ties + 5)).sum())
        variance += (n * (n - 1) * (2 * n + 5) - tied) / 18
    if variance == 0:
        return 1.0
    distance = max(abs(score) - 1, 0) / math.sqrt(variance)
    return float(2 * ndtr(-distance))


def run(
    data: pd.DataFrame,
    value: str,
    time: str,
    by: str | None = None,
    season_length: int | None = None,
    *,
    fill_missing: bool = False,
) -> dict[str, object]:
    """Check each group's trend.

    Args:
        data: One row per period, or per period and group.
        value: The number to check.
        time: The period, such as orders.ordered_at.week.
        by: Check each value of this column on its own.
        season_length: Periods in a repeating pattern, such as 7 for days. Found when left out.
        fill_missing: Read a group's missing period as zero, for a count or a total.
    """
    found, warnings = split(data, value, time, by, fill_missing=fill_missing)
    rows: Records = []
    for series in found:
        season = season_length or max(seasons_in(series), default=1)
        row: dict[str, object] = {
            "group": series.name,
            "direction": "Not enough data",
            "change_per_period": None,
            "p_value": None,
            "periods": len(series.amounts),
            "season_length": season,
        }
        if len(series.amounts) >= max(FEWEST, MIN_SEASONS * season):
            row["change_per_period"] = slope_of(series.amounts, season)
            row["p_value"] = p_value_of(series.amounts, season)
        rows.append(row)
    table = pd.DataFrame(rows, columns=RETURNS["trends"])
    tested = table["p_value"].notna()
    table.loc[tested, "p_value"] = holm(table.loc[tested, "p_value"].astype(float).tolist())
    clear = tested & (table["p_value"].astype(float) < SIGNIFICANCE)
    change = table["change_per_period"].astype(float)
    table.loc[tested, "direction"] = "No clear trend"
    table.loc[clear & (change > 0), "direction"] = "Growing"
    table.loc[clear & (change < 0), "direction"] = "Shrinking"
    return {
        "summary": _summary(table, words(value)),
        "warnings": warnings + many(int(tested.sum()), "trends"),
        "trends": table,
    }


def _summary(table: pd.DataFrame, value: str) -> str:
    directions = table["direction"].tolist()
    if len(directions) != 1:
        growing, shrinking = directions.count("Growing"), directions.count("Shrinking")
        return (
            f"Of {len(directions)} groups, {growing} {'is' if growing == 1 else 'are'} growing "
            f"and {shrinking} {'is' if shrinking == 1 else 'are'} shrinking."
        )
    if directions[0] not in {"Growing", "Shrinking"}:
        return f"{directions[0]} in {value}."
    change = float(table["change_per_period"].astype(float).iloc[0])
    way = "growing" if change > 0 else "shrinking"
    return f"{value.capitalize()} is {way} by about {about(change)} a period."
