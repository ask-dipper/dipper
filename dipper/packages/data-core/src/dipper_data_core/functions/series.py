"""Time series for the statistics functions: one clean, evenly spaced series per group."""

from dataclasses import dataclass
from typing import TYPE_CHECKING

import numpy as np
import pandas as pd

from dipper_data_core.functions.support import (
    InputProblemError,
    groups,
    need,
    need_periods,
    numbers,
)

if TYPE_CHECKING:
    from dipper_data_core.functions.support import Vector

DAY, WEEK, MONTH, QUARTER = 1, 7, 28, 90
SHORTEST_YEAR = 365
MIN_SEASONS = 3
REPEATS = 0.5


@dataclass
class Series:
    """One group's values in time order."""

    name: str
    times: pd.Series
    amounts: Vector


def split(
    data: pd.DataFrame, value: str, time: str, by: str | None, *, fill_missing: bool
) -> tuple[list[Series], list[str]]:
    """One series per group over the periods the whole table covers, and what was left out.

    A group with a missing period is left out, unless `fill_missing` reads it as zero, which is
    right for counts and totals and wrong for rates and averages.
    """
    need(data, value)
    need_periods(data, time)
    periods = pd.Index(data[time].drop_duplicates()).sort_values()
    kept: list[Series] = []
    short = 0
    for name, rows in groups(data, by):
        if bool(rows[time].duplicated().any()):
            hint = "Give the column that repeats as by." if by is None else "Check the query."
            msg = f"There is more than one row for the same {time}. {hint}"
            raise InputProblemError(msg)
        ordered = rows.set_index(time)[[value]].reindex(periods)
        if fill_missing:
            ordered = ordered.fillna(0)
        elif by is not None and bool(ordered[value].isna().any()):
            short += 1
            continue
        kept.append(Series(name, periods.to_series(), numbers(ordered, value)))
    left_out = (
        f"{short} left out for having a period with no value. "
        "Set fill_missing to true to read those as zero, for a count or a total."
    )
    return kept, [left_out] if short else []


def candidates(times: pd.Series) -> list[int]:
    """The seasons this spacing could have, in periods: days repeat weekly, months yearly."""
    if len(times) <= 1 or not pd.api.types.is_datetime64_any_dtype(times.dtype):
        return []
    days = float(np.median(np.diff(times.to_numpy(dtype="datetime64[D]")).astype(np.float64)))
    if days == DAY:
        return [7, 365]
    if days == WEEK:
        return [52]
    if MONTH <= days < QUARTER:
        return [12]
    return [4] if QUARTER <= days < SHORTEST_YEAR else []


def slope_of(values: Vector, season: int) -> float:
    """The middle of the slopes between every two periods a whole number of seasons apart."""
    lags = range(season, len(values), season)
    return float(np.median(np.concatenate([(values[lag:] - values[:-lag]) / lag for lag in lags])))


def detrended(values: Vector) -> Vector:
    """What is left after one straight line."""
    at = np.arange(len(values), dtype=np.float64)
    slope, start = np.polyfit(at, values, 1)
    return values - (start + slope * at)


def seasons_in(series: Series) -> list[int]:
    """The candidate seasons that show: three repeats, and each like the one before it."""
    found: list[int] = []
    for period in candidates(series.times):
        if len(series.amounts) < MIN_SEASONS * period:
            continue
        left = detrended(series.amounts)
        before, after = left[:-period], left[period:]
        flat = float(np.ptp(left)) <= 1e-8 * max(1.0, float(np.abs(series.amounts).max()))
        varies = not flat and before.std() > 0 and after.std() > 0
        if varies and float(np.corrcoef(before, after)[0, 1]) >= REPEATS:
            found.append(period)
    return found
