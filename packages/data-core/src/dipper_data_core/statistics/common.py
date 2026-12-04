"""Shared numeric validation and result construction."""

from math import isfinite

import numpy as np
from numpy.typing import NDArray

from dipper_data_core.statistics.schema import Column, Evidence, Method, Request, Result, Row, Table

SIGNIFICANCE = 0.05
MIN_POINTS = 8
MIN_GROUP = 30
SEED = 32
CAUSATION = "A link doesn't show that one causes the other."
NOT_ENOUGH = "There isn't enough data to answer this yet."
WHOLE, TENTHS, HUNDREDTHS = 100, 10, 0.01
type Vector = NDArray[np.float64]


def numbers(rows: list[Row], field: str) -> Vector:
    """Require a complete finite numeric column; never turn missing observations into zero."""
    values: list[float] = []
    for row in rows:
        value = row.get(field)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not isfinite(value):
            msg = f"{field} must contain only finite numbers, with no missing observations."
            raise ValueError(msg)
        values.append(float(value))
    return np.asarray(values, dtype=np.float64)


def result(request: Request, name: str, verdict: str) -> Result:
    """Start a result without statistical evidence until a method can supply it."""
    return Result(
        verdict=verdict,
        strength=Evidence(label=""),
        confidence=Evidence(label="Not enough data"),
        method=Method(name=name, points=len(request.rows)),
    )


def evidence(
    measure: str, value: float, p_value: float, words: tuple[str, str]
) -> tuple[Evidence, Evidence]:
    """The measured size by its name, and the test as `words`: when it is clear, and when not."""
    return (
        Evidence(label=measure, value=value),
        Evidence(label=words[0] if p_value < SIGNIFICANCE else words[1], p_value=p_value),
    )


def plain(value: float) -> str:
    """A number as a person would say it: 1,149, 12.5, or 0.38."""
    size = abs(value)
    if size >= WHOLE:
        return f"{value:,.0f}"
    if size >= HUNDREDTHS:
        return f"{value:.1f}" if size >= TENTHS else f"{value:.2f}"
    return "0" if value == 0 else f"{value:.2g}"


def moved(value: float) -> str:
    """A difference by its direction: 1,149 higher, or 658 lower."""
    return f"{_trimmed(plain(abs(value)))} {'higher' if value >= 0 else 'lower'}"


def about(value: float) -> str:
    """A size without its sign or trailing zeros."""
    return _trimmed(plain(abs(value)))


def _trimmed(number: str) -> str:
    return number.rstrip("0").rstrip(".") if "." in number else number


def trait_words(name: str) -> str:
    """A trait as words: customers.order_count is order count, and channel=pos is channel pos."""
    field, _, category = name.partition("=")
    words = field.rsplit(".", 1)[-1].replace("_", " ")
    return f"{words} {category}" if category else words


def table(rows: list[Row]) -> Table:
    """Describe a summary table without inferring any customer-level output."""
    columns: list[Column] = []
    for name, value in (rows[0] if rows else {}).items():
        kind = "boolean" if isinstance(value, bool) else "number"
        columns.append(
            Column(
                name=name,
                title=name.replace("_", " ").capitalize(),
                type="string" if isinstance(value, str) else kind,
            )
        )
    return Table(columns=columns, rows=rows)
