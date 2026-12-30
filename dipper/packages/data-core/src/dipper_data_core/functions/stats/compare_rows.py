"""Which rows two tables share, which only one has, and which values differ.

Use it to check one system against another, such as a store's stock against the warehouse's, a
supplier's price list against yours, or a copy against what it was copied from. It pairs rows by
the columns that name them, then compares the values of each pair. To ask whether two groups of
rows differ by more than chance, use test_difference.
"""

from typing import TYPE_CHECKING

import numpy as np
import pandas as pd

from dipper_data_core.functions.support import InputProblemError, is_number, need

if TYPE_CHECKING:
    from numpy.typing import NDArray

RETURNS = {
    "differences": ["key", "column", "first_value", "second_value"],
    "only_in_first": ["key"],
    "only_in_second": ["key"],
    "repeated": ["table", "key", "rows"],
}
# Between the parts of a key while rows are paired. No real value holds it.
SPLIT = "\x1f"


def as_text(value: object) -> str:
    """One value as text. A whole number reads the same whether or not it was kept as a decimal."""
    if isinstance(value, pd.Timestamp):
        return value.isoformat()
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else repr(float(value))
    return str(value)


def as_numbers(values: pd.Series) -> pd.Series | None:
    """The values as numbers, or nothing when one of them isn't a number."""
    if pd.api.types.is_bool_dtype(values) or pd.api.types.is_datetime64_any_dtype(values):
        return None
    found = pd.to_numeric(values, errors="coerce")
    return None if (found.isna() & values.notna()).any() else found


def close(first: pd.Series, second: pd.Series, tolerance: float) -> NDArray[np.bool_]:
    """Which pairs of numbers are the same.

    A decimal may be off by what adding decimals leaves behind. A whole number may not: in a
    13-digit barcode that much is another product.
    """
    exact = (first - second).abs().le(tolerance).to_numpy(dtype=np.bool_, na_value=False)
    left, right = (
        first.to_numpy(dtype=np.float64, na_value=np.nan),
        second.to_numpy(dtype=np.float64, na_value=np.nan),
    )
    whole = (left == np.trunc(left)) & (right == np.trunc(right)) & np.isfinite(left - right)
    near = np.isclose(left, right, rtol=1e-12, atol=tolerance)
    return np.asarray(exact | (near & ~whole), dtype=np.bool_)


def differs(first: pd.Series, second: pd.Series, tolerance: float) -> NDArray[np.bool_]:
    """Which pairs differ. Two missing values are the same. One missing value is a difference."""
    here, there = first.notna().to_numpy(), second.notna().to_numpy()
    # Text on both sides stays text, so the codes 007 and 7 differ.
    numeric = is_number(first.to_frame("v"), "v") or is_number(second.to_frame("v"), "v")
    left, right = (as_numbers(first), as_numbers(second)) if numeric else (None, None)
    if left is not None and right is not None:
        same = close(left, right, tolerance)
    else:
        same = first.map(as_text).to_numpy() == second.map(as_text).to_numpy()
    return np.asarray((here != there) | (here & there & ~same), dtype=np.bool_)


class Side:
    """One table, its rows by key: those that can be paired, and those whose key repeats."""

    def __init__(self, data: pd.DataFrame, key: list[str]) -> None:
        """Set aside rows with no key, and rows whose key isn't theirs alone."""
        whole = data[data[key].notna().all(axis=1)]
        parts = [whole[column].map(as_text) for column in key]
        names = [SPLIT.join(row) for row in zip(*parts, strict=True)]
        rows = whole.set_axis(pd.Index(names, dtype="object"), axis=0)
        again = rows.index.duplicated(keep=False)
        self.no_key = len(data) - len(whole)
        self.keys = set(names)
        self.rows = rows[~again]
        self.repeated = rows.index[again].value_counts().sort_index()

    def without(self, other: Side) -> pd.DataFrame:
        """The keys the other table doesn't have at all."""
        return pd.DataFrame({"key": shown(sorted(self.keys - other.keys))}, dtype="object")


def shown(keys: list[str]) -> list[str]:
    """Keys as people read them, such as MUG / Blue."""
    return [key.replace(SPLIT, " / ") for key in keys]


def in_second(asked: list[str] | None, first: list[str], what: str) -> list[str]:
    """The second table's names for these columns: the same ones unless given."""
    if asked is None:
        return first
    if len(asked) != len(first):
        msg = f"{what} needs one column for each of {', '.join(first)}, in the same order."
        raise InputProblemError(msg)
    return asked


def run(
    first: pd.DataFrame,
    second: pd.DataFrame,
    key: list[str],
    columns: list[str],
    second_key: list[str] | None = None,
    second_columns: list[str] | None = None,
    tolerance: float = 0,
) -> dict[str, object]:
    """Pair the rows and compare them.

    Args:
        first: One table, one row per thing, such as a product in your store.
        second: The other table, one row per the same kind of thing.
        key: The columns of the first table that name a row, such as a SKU. Together, no two rows
            share them.
        columns: The columns of the first table to compare. Give none to check only which rows
            each table has.
        second_key: The second table's names for `key`, in the same order, when they differ.
        second_columns: The second table's names for `columns`, in the same order, when they differ.
        tolerance: How far apart two numbers may be and still count as the same.
    """
    if not key:
        msg = "key needs at least one column that names a row, such as a SKU."
        raise InputProblemError(msg)
    if tolerance < 0:
        msg = "tolerance can't be below zero."
        raise InputProblemError(msg)
    other_key = in_second(second_key, key, "second_key")
    other_columns = in_second(second_columns, columns, "second_columns")
    need(first, *key, *columns)
    need(second, *other_key, *other_columns)
    left, right = Side(first, key), Side(second, other_key)
    paired = sorted(set(left.rows.index) & set(right.rows.index))
    left_rows, right_rows = left.rows.loc[paired], right.rows.loc[paired]
    found: list[pd.DataFrame] = []
    changed = np.zeros(len(paired), dtype=np.bool_)
    for name, other in zip(columns, other_columns, strict=True):
        ours, theirs = left_rows[name], right_rows[other]
        off = differs(ours, theirs, tolerance)
        changed |= off
        found.append(_lines(name, ours[off], theirs[off]))
    differences = pd.concat(
        [pd.DataFrame(columns=RETURNS["differences"], dtype="object"), *found], ignore_index=True
    )
    counts = {
        "in_both": len(paired),
        "same": int((~changed).sum()),
        "different": int(changed.sum()),
    }
    only_first, only_second = left.without(right), right.without(left)
    return {
        "summary": _summary(counts, len(only_first), len(only_second), compared=bool(columns)),
        "warnings": _warnings({"first": left, "second": right}),
        **counts,
        "differences": differences,
        "only_in_first": only_first,
        "only_in_second": only_second,
        "repeated": _repeated({"first": left, "second": right}),
    }


def _lines(name: str, ours: pd.Series, theirs: pd.Series) -> pd.DataFrame:
    """One line for each pair whose value differs, both values as text and a missing one empty."""
    values = [
        [None if gone else as_text(value) for value, gone in zip(side, side.isna(), strict=True)]
        for side in (ours, theirs)
    ]
    return pd.DataFrame(
        {
            "key": shown([str(key) for key in ours.index]),
            "column": name,
            "first_value": values[0],
            "second_value": values[1],
        },
        dtype="object",
    )


def _repeated(sides: dict[str, Side]) -> pd.DataFrame:
    rows = [
        {"table": name, "key": key, "rows": int(count)}
        for name, side in sides.items()
        for key, count in zip(shown(list(side.repeated.index)), side.repeated, strict=True)
    ]
    return pd.DataFrame(rows, columns=RETURNS["repeated"])


def _warnings(sides: dict[str, Side]) -> list[str]:
    said: list[str] = []
    for name, side in sides.items():
        if side.no_key:
            said.append(f"Rows with no key in the {name} table, left out: {side.no_key:,}.")
        if len(side.repeated):
            said.append(
                f"Keys on more than one row of the {name} table, so not compared: "
                f"{len(side.repeated):,}. They are in the repeated table."
            )
    return said


def _summary(counts: dict[str, int], first: int, second: int, *, compared: bool) -> str:
    if not counts["in_both"]:
        shared = "No row could be paired. Check that the key means the same thing in both tables."
    elif not compared:
        shared = f"In both tables: {counts['in_both']:,}."
    elif not counts["different"]:
        shared = f"Every one of the {counts['in_both']:,} rows compared is the same in both."
    else:
        are = "is" if counts["different"] == 1 else "are"
        shared = f"{counts['different']:,} of {counts['in_both']:,} rows compared {are} different."
    return f"{shared} Only in the first table: {first:,}. Only in the second: {second:,}."
