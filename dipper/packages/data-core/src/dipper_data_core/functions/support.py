"""Small helpers the statistics functions share. Any function may import them.

`from dipper_data_core.functions.support import numbers, words`
"""

from typing import TYPE_CHECKING

import numpy as np
import pandas as pd

if TYPE_CHECKING:
    from collections.abc import Hashable, Iterator, Sequence

    from numpy.typing import NDArray

type Vector = NDArray[np.float64]
type Records = list[dict[str, object]]

SIGNIFICANCE = 0.05
# The fewest rows, or periods, a statistic says anything about.
FEWEST = 8
WHOLE, TENTHS, HUNDREDTHS = 100, 10, 0.01
ALL = "All"


class InputProblemError(ValueError):
    """The data or a setting can't be used. The caller reads the message, with no traceback."""


def need(data: pd.DataFrame, *columns: str | None) -> None:
    """Stop with the columns there are when one that was asked for is missing."""
    missing = [name for name in columns if name is not None and name not in data.columns]
    if missing:
        there = ", ".join(map(str, data.columns))
        msg = f"There is no column {', '.join(missing)}. The table has {there}."
        raise InputProblemError(msg)


def numbers(data: pd.DataFrame, column: str) -> Vector:
    """The column as numbers. A missing value stops the function: it is never read as zero."""
    need(data, column)
    try:
        values = data[column].to_numpy(dtype=np.float64, na_value=np.nan)
    except (TypeError, ValueError) as error:
        msg = f"{column} has to hold only numbers."
        raise InputProblemError(msg) from error
    if not np.isfinite(values).all():
        raise _no_value(column)
    return values


def need_periods(data: pd.DataFrame, time: str) -> None:
    """Stop when a row has no period, which would otherwise sort as the latest one."""
    need(data, time)
    if bool(data[time].isna().any()):
        raise _no_value(time)


def _no_value(column: str) -> InputProblemError:
    return InputProblemError(
        f"{column} has rows with no value. Filter them out, or choose a longer period."
    )


def is_number(data: pd.DataFrame, column: str) -> bool:
    """Whether the column holds numbers, so not text, true or false, or dates."""
    kind = data[column].dtype
    return pd.api.types.is_numeric_dtype(kind) and not pd.api.types.is_bool_dtype(kind)


def words(column: str) -> str:
    """A column as words: orders.net_revenue is net revenue."""
    return column.rsplit(".", 1)[-1].replace("_", " ")


def about(value: float) -> str:
    """A size as a person would say it, without its sign: 1,149, 12.5, or 0.38."""
    size = abs(value)
    if size >= WHOLE:
        return f"{size:,.0f}"
    if size < HUNDREDTHS:
        return f"{size:.2g}"
    number = f"{size:.1f}" if size >= TENTHS else f"{size:.2f}"
    return number.rstrip("0").rstrip(".")


def signed(value: float) -> str:
    """A number as a person would say it, with its sign."""
    return f"-{about(value)}" if value < 0 else about(value)


def groups(data: pd.DataFrame, by: str | None) -> Iterator[tuple[str, pd.DataFrame]]:
    """Each value of `by` with its rows, or every row at once."""
    if by is None:
        yield ALL, data
        return
    need(data, by)
    found: Iterator[tuple[Hashable, pd.DataFrame]] = iter(data.groupby(by, sort=True, dropna=False))
    for name, rows in found:
        yield str(name), rows


def holm(p_values: Sequence[float]) -> list[float]:
    """Holm's correction, so testing many things at once doesn't make chance look like a finding."""
    order = sorted(range(len(p_values)), key=lambda index: p_values[index])
    adjusted = [1.0] * len(p_values)
    highest = 0.0
    for rank, index in enumerate(order):
        highest = min(1.0, max(highest, p_values[index] * (len(p_values) - rank)))
        adjusted[index] = highest
    return adjusted


def many(count: int, what: str) -> list[str]:
    """Says that testing many at once raised the bar."""
    if count <= 1:
        return []
    return [f"{count} {what} were checked, so each had to pass a higher bar to count as clear."]
