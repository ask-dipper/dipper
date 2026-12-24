"""Which traits set a group of rows apart from the rest, most different first.

Use it for groups of rows, such as returned orders against kept ones, or the clusters from cluster.
It ranks patterns, which don't add up to a total and don't show a cause. To split a change in one
number into its parts, use explain_change. To ask only whether two averages differ, use
test_difference.
"""

import numpy as np
import pandas as pd
from scipy.special import ndtr
from scipy.stats import mannwhitneyu

from dipper_data_core.functions.support import (
    FEWEST,
    SIGNIFICANCE,
    InputProblemError,
    Records,
    Vector,
    holm,
    is_number,
    many,
    need,
    words,
)

RETURNS = {
    "traits": ["group", "trait", "in_group", "others", "effect", "p_value", "clear"],
}
MOST_LABELS = 50


def of_number(inside: Vector, outside: Vector) -> dict[str, object]:
    """Averages, and how often a row in the group is higher than one outside it, from -1 to 1."""
    test = mannwhitneyu(inside, outside, method="asymptotic")
    p_value = float(test.pvalue)
    return {
        "in_group": float(inside.mean()),
        "others": float(outside.mean()),
        "effect": 2 * float(test.statistic) / (len(inside) * len(outside)) - 1,
        # Values that are all the same have no test, and no difference.
        "p_value": p_value if np.isfinite(p_value) else 1.0,
    }


def of_label(inside: float, outside: float, sizes: tuple[int, int]) -> dict[str, object]:
    """The share with a label in the group and outside it, and the gap between them."""
    left, right = sizes
    pooled = (inside * left + outside * right) / (left + right)
    error = float(np.sqrt(pooled * (1 - pooled) * (1 / left + 1 / right)))
    return {
        "in_group": inside,
        "others": outside,
        "effect": inside - outside,
        "p_value": float(2 * ndtr(-abs(inside - outside) / error)) if error > 0 else 1.0,
    }


def compared(rows: pd.DataFrame, column: str, chosen: pd.Series) -> Records:
    """One line for a number, or one for each value of a text column."""
    known = rows[column].notna()
    inside, outside = rows.loc[known & chosen, column], rows.loc[known & ~chosen, column]
    sizes = len(inside), len(outside)
    if min(sizes) < FEWEST:
        return []
    if is_number(rows, column):
        left, right = (part.to_numpy(dtype=np.float64) for part in (inside, outside))
        return [{"trait": column} | of_number(left, right)]
    left_labels, right_labels = inside.astype(str), outside.astype(str)
    labels = sorted(set(left_labels) | set(right_labels))
    if len(labels) > MOST_LABELS:
        msg = f"{column} has more than {MOST_LABELS} values. Group them, or leave it out."
        raise InputProblemError(msg)
    return [
        {"trait": f"{column} = {label}"}
        | of_label(float(left_labels.eq(label).mean()), float(right_labels.eq(label).mean()), sizes)
        for label in labels
    ]


def run(
    data: pd.DataFrame, group: str, traits: list[str], only: str | None = None
) -> dict[str, object]:
    """Rank the traits.

    Args:
        data: One row per thing, such as a customer or an order.
        group: The column that says which group a row is in.
        traits: The columns to compare. Leave out any the group was defined by.
        only: Explain this one group. Every group is explained when left out.
    """
    need(data, group, *traits)
    rows = data[data[group].notna()]
    labels = rows[group].astype(str)
    names = [only] if only is not None else sorted(labels.unique())
    lines: Records = []
    small: list[str] = []
    for name in names:
        chosen = labels == name
        if min(int(chosen.sum()), int((~chosen).sum())) < FEWEST:
            small.append(name)
            continue
        for trait in traits:
            if trait != group:
                lines += [{"group": name} | line for line in compared(rows, trait, chosen)]
    table = pd.DataFrame(lines, columns=RETURNS["traits"])
    table["p_value"] = holm(table["p_value"].astype(float).tolist())
    table["clear"] = table["p_value"].astype(float) < SIGNIFICANCE
    size = table["effect"].astype(float).abs()
    table = table.assign(size=size).sort_values(["group", "size"], ascending=[True, False])
    table = table.drop(columns="size").reset_index(drop=True)
    warnings = many(len(table), "traits")
    if small:
        few = ", ".join(small[:5])
        warnings.append(f"Too few rows inside or outside the group to explain {few}.")
    return {"summary": _summary(table), "warnings": warnings, "traits": table}


def _way(*, higher: bool, gap: float) -> str:
    """Which way a number differs. A few huge values can pull its average the other way."""
    usual, other = ("higher", "lower") if higher else ("lower", "higher")
    if gap != 0 and (gap > 0) != higher:
        return f"it is usually {usual}, though its average is {other}"
    return f"it is {usual}"


def _summary(table: pd.DataFrame) -> str:
    clear = table[table["clear"].astype(bool)]
    if clear.empty:
        return "No trait clearly sets a group apart."
    lines: list[str] = []
    for name, rows in clear.groupby("group", sort=False):
        trait, _, label = str(rows["trait"].iloc[0]).partition(" = ")
        higher = float(rows["effect"].astype(float).iloc[0]) > 0
        if label:
            way = f"{label} is {'more' if higher else 'less'} common"
        else:
            way = _way(higher=higher, gap=float(rows["in_group"].iloc[0] - rows["others"].iloc[0]))
        lines.append(f"{name}: most different by {words(trait)}, where {way}.")
    return " ".join(lines)
