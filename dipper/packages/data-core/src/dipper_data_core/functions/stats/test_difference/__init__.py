"""Whether a gap between two groups or periods is real, or could be chance.

It compares averages over rows, so give it repeated observations, such as one row per day or per
order, never two totals. `group` holds what to compare, such as compareDateRange for two periods or
orders.channel for channels. Use `by` to ask the same of many products at once. The test is Welch's
t-test, which allows the groups to differ in size and spread. To learn which traits set two groups
apart, use explain_difference. To split a change in one total into its parts, use explain_change.
"""

import numpy as np
import pandas as pd
from scipy import stats

from dipper_data_core.functions.support import (
    FEWEST,
    SIGNIFICANCE,
    InputProblemError,
    Records,
    about,
    groups,
    holm,
    many,
    need,
    numbers,
    words,
)

RETURNS = {
    "differences": [
        "of",
        "group",
        "baseline",
        "average",
        "baseline_average",
        "difference",
        "low",
        "high",
        "p_value",
        "result",
    ]
}

ALIKE = (
    "Each row counts as separate evidence. Days in a row are often alike, which can make a "
    "difference look surer than it is."
)


def run(
    data: pd.DataFrame,
    value: str,
    group: str,
    baseline: str | None = None,
    by: str | None = None,
) -> dict[str, object]:
    """Compare each group's average with the baseline's.

    Args:
        data: One row per observation, such as a day or an order.
        value: The number to compare.
        group: The column that says which group a row is in.
        baseline: The group to compare the others with. The first one in the data when left out.
        by: Make the comparison for each value of this column.
    """
    need(data, value, group, by)
    labels = data[group].astype(str)
    order = list(dict.fromkeys(labels))
    against = order[0] if baseline is None and order else str(baseline)
    if against not in order or len(order) <= 1:
        msg = f"{group} needs at least two groups, one of them the baseline. It has {order[:10]}."
        raise InputProblemError(msg)
    rows: Records = []
    for name, part in groups(data, by):
        values, inside = numbers(part, value), labels.loc[part.index].to_numpy()
        base = values[inside == against]
        for other in order:
            sample = values[inside == other]
            if other == against or (len(sample) == 0 and by is not None):
                continue
            row: dict[str, object] = {"of": name, "group": other, "baseline": against}
            row["result"] = "Not enough data"
            if min(len(sample), len(base)) >= FEWEST:
                row |= _tested(sample, base)
            rows.append(row)
    table = pd.DataFrame(rows, columns=RETURNS["differences"])
    tested = table["p_value"].notna()
    table.loc[tested, "p_value"] = holm(table.loc[tested, "p_value"].astype(float).tolist())
    clear = tested & (table["p_value"].astype(float) < SIGNIFICANCE)
    table.loc[tested, "result"] = "Could be chance"
    table.loc[clear, "result"] = "Clear difference"
    return {
        "summary": _summary(table, words(value)),
        "warnings": [
            *many(int(tested.sum()), "differences"),
            ALIKE,
        ],
        "differences": table,
    }


def _tested(sample: np.ndarray, base: np.ndarray) -> dict[str, object]:
    difference = float(sample.mean() - base.mean())
    row: dict[str, object] = {
        "average": float(sample.mean()),
        "baseline_average": float(base.mean()),
        "difference": difference,
    }
    if np.ptp(sample) == 0 and np.ptp(base) == 0:
        # Nothing varies, so any gap at all is a real one.
        return row | {"low": difference, "high": difference, "p_value": float(difference == 0)}
    test = stats.ttest_ind(sample, base, equal_var=False)
    interval = test.confidence_interval(0.95)
    return row | {
        "low": float(interval.low),
        "high": float(interval.high),
        "p_value": float(test.pvalue),
    }


def _summary(table: pd.DataFrame, value: str) -> str:
    results = table["result"].tolist()
    if len(results) != 1:
        return f"{results.count('Clear difference')} of {len(results)} differences are clear."
    if results[0] == "Not enough data":
        return "There isn't enough data to compare."
    difference = float(table["difference"].astype(float).iloc[0])
    way = "higher" if difference >= 0 else "lower"
    sure = "is unlikely to be chance" if results[0] == "Clear difference" else "could be chance"
    return f"Average {value} is {about(difference)} {way}, which {sure}."
