"""Which parts of a number made it move between two periods. The parts add up to the change exactly.

For a total, such as net revenue by product, give `value`. Each part's change is its share of the
move. For an average or rate, such as AOV by product type, also give `weight`, what it is divided
by: `value` net revenue and `weight` orders give AOV. The change then splits into mix, from more or
fewer orders in a part that is above or below average, and rate, from the part's own average moving.
Set `explain` to total to also split a total into volume, mix, and rate. It says where a change came
from, never why. To learn which traits set two groups of rows apart, use explain_difference.
"""

import math
from typing import Literal

import numpy as np
import pandas as pd

from dipper_data_core.functions.support import InputProblemError, about, need, numbers, words

RETURNS = {"parts": ["part", "before", "after", "change"]}


def run(
    data: pd.DataFrame,
    value: str,
    part: str,
    period: str,
    before: str | None = None,
    weight: str | None = None,
    explain: Literal["average", "total"] = "average",
) -> dict[str, object]:
    """Split the change.

    Args:
        data: One row per part and period. Several rows are added up.
        value: The number that moved, as a total for each part.
        part: What to split it by, such as products.product_type.
        period: The column with the two periods, such as compareDateRange.
        before: The earlier period. The first one in the data when left out.
        weight: What the total is divided by, to explain an average or rate.
        explain: With weight, whether to explain the average or the total.
    """
    need(data, part, period)
    labels = data[period].astype(str)
    order = list(dict.fromkeys(labels))
    start = order[0] if before is None and order else str(before)
    if len(order) != 1 + 1 or start not in order:
        msg = f"{period} has to hold exactly two periods. It has {order[:10]}."
        raise InputProblemError(msg)
    parts = data[part].astype(str)

    def totals(column: str) -> tuple[pd.Series, pd.Series]:
        values = pd.Series(numbers(data, column), index=data.index)
        names = sorted(parts.unique())
        early = labels == start
        before, after = (
            values[rows].groupby(parts[rows]).sum().reindex(names).fillna(0.0).astype(float)
            for rows in (early, ~early)
        )
        return before, after

    old, new = totals(value)
    if weight is None:
        table = pd.DataFrame({"before": old, "after": new, "change": new - old})
        return _answer(table, words(value), float(old.sum()), float(new.sum()))
    old_weight, new_weight = totals(weight)
    if min(old_weight.min(), new_weight.min()) < 0 or 0 in {old_weight.sum(), new_weight.sum()}:
        msg = f"{weight} has to be zero or more, and more than zero in both periods."
        raise InputProblemError(msg)
    if (((old_weight == 0) & (old != 0)) | ((new_weight == 0) & (new != 0))).any():
        msg = f"A part has {value} with no {weight}, so it has no average."
        raise InputProblemError(msg)
    return _weighted((old, new), (old_weight, new_weight), explain, words(value), words(weight))


def _weighted(
    totals: tuple[pd.Series, pd.Series],
    weights: tuple[pd.Series, pd.Series],
    explain: str,
    value: str,
    weight: str,
) -> dict[str, object]:
    (old, new), (old_weight, new_weight) = totals, weights
    before, after = float(old.sum() / old_weight.sum()), float(new.sum() / new_weight.sum())
    old_share, new_share = old_weight / old_weight.sum(), new_weight / new_weight.sum()
    # A part in only one period has an average there alone, so all of its effect is mix.
    late_rate = (new / new_weight.replace(0, np.nan)).fillna(old / old_weight.replace(0, np.nan))
    early_rate = (old / old_weight.replace(0, np.nan)).fillna(late_rate)
    early_rate, late_rate = early_rate.fillna(before), late_rate.fillna(before)
    mix = (new_share - old_share) * (early_rate - before)
    rate = new_share * (late_rate - early_rate)
    if explain == "average":
        table = pd.DataFrame(
            {
                "before": early_rate,
                "after": late_rate,
                "share_before": old_share,
                "share_after": new_share,
                "mix": mix,
                "rate": rate,
                "change": mix + rate,
            }
        )
        return _answer(table, f"{value} per {weight}", before, after)
    size = float(new_weight.sum())
    volume = (size - float(old_weight.sum())) * old_share * early_rate
    table = pd.DataFrame(
        {
            "before": old,
            "after": new,
            "volume": volume,
            "mix": size * mix,
            "rate": size * rate,
            "change": volume + size * (mix + rate),
        }
    )
    return _answer(table, value, float(old.sum()), float(new.sum()))


def _answer(table: pd.DataFrame, name: str, before: float, after: float) -> dict[str, object]:
    ordered = table.reindex(table["change"].abs().sort_values(ascending=False).index)
    change = after - before
    summary = f"{name.capitalize()} didn't change."
    # Adding decimals in another order can leave a tiny gap between equal totals.
    if not math.isclose(before, after, rel_tol=1e-12):
        way = "rose" if change > 0 else "fell"
        summary = (
            f"{name.capitalize()} {way} by {about(change)}, {about(before)} to {about(after)}."
        )
    most = float(ordered["change"].iloc[0]) if len(ordered) else 0.0
    if most != 0:
        sign = "added" if most >= 0 else "took off"
        summary += f" {ordered.index[0]} {sign} the most, {about(most)}."
    effects = {
        effect: float(table[effect].sum())
        for effect in ("volume", "mix", "rate")
        if effect in table.columns
    }
    return {
        "summary": summary,
        "before": before,
        "after": after,
        "change": change,
        **effects,
        "parts": ordered.rename_axis("part").reset_index(),
    }
