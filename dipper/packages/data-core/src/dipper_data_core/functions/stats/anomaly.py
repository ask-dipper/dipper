"""Which rows are unusual, against their own history or against their peers.

With `time`, each group's periods are compared with what its own trend and weekly or yearly pattern
expect: is this product's week unusual for this product? Set `window` to judge a longer stretch,
such as 14 for two weeks of days, against earlier stretches of the same length. Without `time`, each
row is compared with the other rows of its group: is this product's return rate unusual for its
category? The range is built from medians, so the unusual rows themselves don't widen it.
"""

import numpy as np
import pandas as pd
from scipy.special import ndtr, ndtri
from statsmodels.tsa.seasonal import MSTL

from dipper_data_core.functions.series import Series, seasons_in, slope_of, split
from dipper_data_core.functions.support import (
    FEWEST,
    InputProblemError,
    Vector,
    groups,
    many,
    numbers,
    words,
)

RETURNS = {"points": ["group", "value", "expected", "low", "high", "unusual"]}
# These turn a median, or a mean, absolute deviation into a standard deviation.
FROM_MEDIAN, FROM_MEAN = 1.4826, 1.2533
# How far a period may pull the pattern, in spreads, and how often the pattern is fitted again.
USUAL, REFITS = 2.5, 5


def expected_of(series: Series) -> Vector:
    """What the trend and any repeating pattern expect in each period."""
    values = series.amounts
    seasons = seasons_in(series)
    if seasons:
        # An unusual period would pull its neighbors' pattern with it, so fit again with it moved
        # to the edge of its range. MSTL's own robust fit follows ordinary noise too closely, which
        # makes far too many ordinary days look unusual.
        steady = values
        expected = values
        for _ in range(REFITS):
            expected = steady - MSTL(steady, periods=seasons).fit().resid
            reach = USUAL * spread_of(steady - expected)
            steady = np.clip(values, expected - reach, expected + reach)
        return expected
    at = np.arange(len(values), dtype=np.float64)
    slope = slope_of(values, season=1)
    return np.median(values - slope * at) + slope * at


def spread_of(left: Vector) -> float:
    """How far rows usually are from expected, from the median, or the mean when that is zero."""
    distance = np.abs(left)
    middle = FROM_MEDIAN * float(np.median(distance))
    return middle if middle > 0 else FROM_MEAN * float(distance.mean())


def judged(values: Vector, expected: Vector, spreads: float) -> pd.DataFrame:
    """Each value beside its expected range."""
    left = values - expected
    expected = expected + np.median(left)
    smallest = max(float(np.abs(values).max()) * 1e-8, 1e-8)
    width = max(spreads * spread_of(values - expected), smallest)
    return pd.DataFrame(
        {
            "value": values,
            "expected": expected,
            "low": expected - width,
            "high": expected + width,
            "unusual": np.abs(values - expected) > width,
        }
    )


def in_windows(series: Series, window: int) -> Series:
    """The average of each stretch of `window` periods, counted back from the latest."""
    first = len(series.amounts) % window
    values = series.amounts[first:].reshape(-1, window).mean(axis=1)
    return Series(series.name, series.times.iloc[first::window], values)


type Part = tuple[str, pd.DataFrame, Vector, Vector]


def pointed(parts: list[Part], bar: float) -> pd.DataFrame:
    """Every value of every group, judged. With several groups, the unusual ones come first."""
    tables: list[pd.DataFrame] = []
    for name, others, values, expected in parts:
        table = pd.concat([others, judged(values, expected, bar)], axis=1)
        table.insert(0, "group", name)
        tables.append(table)
    points = pd.concat(tables, ignore_index=True)
    if len(parts) == 1:
        return points
    # Many groups can have more rows than anyone is shown.
    return points.sort_values("unusual", ascending=False, kind="stable", ignore_index=True)


def run(
    data: pd.DataFrame,
    value: str,
    time: str | None = None,
    by: str | None = None,
    window: int = 1,
    spreads: float = 3.5,
    *,
    fill_missing: bool = False,
) -> dict[str, object]:
    """Judge each row, or each stretch of periods.

    Args:
        data: One row per period, per period and group, or, without time, per thing to judge.
        value: The number to judge.
        time: The period. Leave it out to compare rows with their peers.
        by: Judge each value of this column on its own. Without time, the peers to compare with.
        window: How many periods make one stretch, counted back from the latest.
        spreads: How many usual spreads away counts as unusual. Fewer finds more.
        fill_missing: Read a group's missing period as zero, for a count or a total.
    """
    if window < 1 or spreads <= 0:
        msg = "window has to be 1 or more, and spreads more than 0."
        raise InputProblemError(msg)
    parts: list[Part] = []
    warnings: list[str] = []
    small = 0
    if time is None:
        for name, rows in groups(data, by):
            values = numbers(rows, value)
            # The answer's own columns win over ones of the same name.
            others = rows.drop(columns=[value, *RETURNS["points"]], errors="ignore")
            if len(values) < FEWEST:
                small += 1
                continue
            parts.append(
                (
                    name,
                    others.reset_index(drop=True),
                    values,
                    np.full(len(values), np.median(values)),
                )
            )
    else:
        found, warnings = split(data, value, time, by, fill_missing=fill_missing)
        for each in found:
            series = each if window == 1 else in_windows(each, window)
            if len(series.amounts) < FEWEST:
                small += 1
                continue
            when = pd.DataFrame({time: series.times.to_numpy()})
            parts.append((series.name, when, series.amounts, expected_of(series)))
    if small:
        warnings.append(f"{small} left out for having fewer than {FEWEST} rows to compare.")
    if not parts:
        return {
            "summary": "There isn't enough data to say what is usual.",
            "warnings": warnings,
            "points": pd.DataFrame(columns=RETURNS["points"]),
        }
    # Judging many groups at once widens the range, so the number of false alarms stays the same.
    bar = float(-ndtri(ndtr(-spreads) / len(parts)))
    points = pointed(parts, bar)
    count = int(points["unusual"].sum())
    return {
        "summary": f"{count or 'None'} of {len(points)} {words(value)} values "
        f"{'is' if count == 1 else 'are'} unusual.",
        "warnings": warnings + many(len(parts), "groups"),
        "points": points,
    }
