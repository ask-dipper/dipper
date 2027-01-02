"""The regression explain_factors and predict_outcome share."""

from dataclasses import dataclass, field
from typing import TYPE_CHECKING

import numpy as np
from scipy import linalg

from dipper_data_core.functions.series import MIN_SEASONS, candidates
from dipper_data_core.functions.support import (
    InputProblemError,
    is_number,
    need,
    need_periods,
    numbers,
    words,
)

if TYPE_CHECKING:
    import pandas as pd

    from dipper_data_core.functions.support import Vector

MOST_LABELS = 20
WEEKDAYS, MONTHS = 7, 12
ROWS_EACH = 5
SAME = 1e-9
# What arithmetic on decimals leaves behind, as a share of the outcome's size.
ROUNDING = 1e-10


@dataclass
class Design:
    """The factors as columns of numbers, beside what is allowed for but not reported."""

    names: list[str]
    factors: Vector
    # An intercept, and with time, the trend and any weekly or yearly pattern.
    allowed: Vector
    outcome: Vector
    # The text value each text factor is compared with.
    usual: dict[str, str] = field(default_factory=dict[str, str])

    @property
    def matrix(self) -> Vector:
        """Everything the outcome is fitted to, the factors first."""
        return np.column_stack([self.factors, self.allowed])


@dataclass
class Fit:
    """What least squares found, for each column of the design."""

    effects: Vector
    left: Vector
    inverse: Vector
    spare: int


def patterns(times: pd.Series) -> Vector:
    """The trend, and one column for each weekday or month but one, when three repeats show."""
    at = np.arange(len(times), dtype=np.float64)
    columns = [(at - at.mean()) / max(float(at.std()), 1.0)]
    seasons = candidates(times)
    if WEEKDAYS in seasons and len(times) >= MIN_SEASONS * WEEKDAYS:
        day = times.dt.dayofweek.to_numpy()
        columns += [(day == each).astype(np.float64) for each in range(1, WEEKDAYS)]
    elif MONTHS in seasons and len(times) >= MIN_SEASONS * MONTHS:
        month = times.dt.month.to_numpy()
        columns += [(month == each).astype(np.float64) for each in range(2, MONTHS + 1)]
    return np.column_stack(columns)


def design(
    data: pd.DataFrame,
    outcome: str,
    factors: list[str],
    time: str | None,
    lags: dict[str, int] | None = None,
) -> Design:
    """Turn the table into numbers, in time order, with each lagged factor moved to its effect."""
    need(data, outcome, *factors, time, *(lags or {}))
    if not factors or outcome in factors:
        msg = "Give at least one factor, and not the outcome itself."
        raise InputProblemError(msg)
    if time is None and lags:
        msg = "lags need time, the column with the period."
        raise InputProblemError(msg)
    rows = data if time is None else _in_order(data, time)
    late = max((lags or {}).values(), default=0)
    if min((lags or {}).values(), default=0) < 0 or late >= len(rows):
        msg = "A lag is how many periods later the effect shows: 0 or more, and within the data."
        raise InputProblemError(msg)
    names, columns, usual = _factor_columns(rows, factors, lags or {}, late)
    kept = rows.iloc[late:]
    allowed = np.ones((len(kept), 1))
    if time is not None:
        allowed = np.column_stack([allowed, patterns(kept[time])])
    if not columns:
        msg = "The factors never change, so there is nothing to compare."
        raise InputProblemError(msg)
    found = Design(names, np.column_stack(columns), allowed, numbers(kept, outcome), usual)
    _check(found)
    return found


def _in_order(data: pd.DataFrame, time: str) -> pd.DataFrame:
    need_periods(data, time)
    if bool(data[time].duplicated().any()):
        msg = f"There is more than one row for the same {time}. Give one row per period."
        raise InputProblemError(msg)
    return data.sort_values(time)


def _factor_columns(
    rows: pd.DataFrame, factors: list[str], lags: dict[str, int], late: int
) -> tuple[list[str], list[Vector], dict[str, str]]:
    """A column for each number, and one for each text value but the most common."""
    names: list[str] = []
    columns: list[Vector] = []
    usual: dict[str, str] = {}
    for factor in factors:
        lag = lags.get(factor, 0)
        part = rows.iloc[late - lag : len(rows) - lag]
        if is_number(rows, factor):
            names.append(factor)
            columns.append(numbers(part, factor))
            continue
        labels = part[factor].astype(str)
        counts = labels.value_counts()
        if len(counts) > MOST_LABELS:
            msg = f"{factor} has more than {MOST_LABELS} values. Group them, or leave it out."
            raise InputProblemError(msg)
        usual[factor] = str(counts.index[0])
        for label in sorted(set(labels) - {usual[factor]}):
            names.append(f"{factor} = {label}")
            columns.append(np.where(labels == label, 1.0, 0.0))
    return names, columns, usual


def _check(found: Design) -> None:
    """Refuse too few rows, and factors that never change or repeat what the others say."""
    rows, width = found.matrix.shape
    if rows < ROWS_EACH * width:
        msg = (
            f"There are {rows} rows, and {len(found.names)} factors with what is allowed for "
            f"need at least {ROWS_EACH * width}. Use fewer factors, or more data."
        )
        raise InputProblemError(msg)
    for index, name in enumerate(found.names):
        others = np.delete(found.matrix, index, axis=1)
        if unexplained(found.factors[:, index], others) <= SAME:
            msg = (
                f"{words(name)} never changes on its own: it stays the same, or the other factors "
                "or the calendar already say it. Leave one out."
            )
            raise InputProblemError(msg)


def unexplained(column: Vector, others: Vector) -> float:
    """The share of a column's movement the other columns don't already say, from 0 to 1."""
    total = float(((column - column.mean()) ** 2).sum())
    if total <= SAME * max(1.0, float((column**2).sum())):
        return 0.0
    left = column - others @ linalg.lstsq(others, column)[0]
    return float((left**2).sum()) / total


def fitted(matrix: Vector, outcome: Vector) -> Fit:
    """Ordinary least squares."""
    # Scaling each column first keeps large and tiny units from upsetting the solve.
    size = np.sqrt((matrix**2).sum(axis=0))
    size[size == 0] = 1.0
    scaled = matrix / size
    solve = linalg.pinv(scaled)
    effects = solve @ outcome
    left = outcome - scaled @ effects
    # Left as it is, rounding would look like a tiny effect that is never off.
    nothing = ROUNDING * float(np.linalg.norm(outcome))
    effects[np.abs(effects) <= nothing] = 0
    if float(np.linalg.norm(left)) <= nothing:
        left = np.zeros_like(left)
    return Fit(
        effects / size,
        left,
        solve @ solve.T / np.outer(size, size),
        len(outcome) - matrix.shape[1],
    )
