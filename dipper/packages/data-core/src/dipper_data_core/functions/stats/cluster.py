"""Groups rows that are alike, for any kind of row: customers, products, regions, or orders.

Choose the columns that say what alike means, and how each is encoded: `scale` for a number,
`log` for a number a few rows dominate, such as spend, `ordinal` for ordered text such as sizes,
with its order in `orders`, and `one_hot` for any other text. Every column counts the same. It is
k-means, with the number of groups taken from the elbow: where one more group stops helping much.
`elbow` holds the whole curve, so give `k` when another number reads better. `rows` is the data
with a cluster on each row, to use in another function, and `clusters` describes each one.
"""

from typing import TYPE_CHECKING, Literal

import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.metrics import silhouette_score

from dipper_data_core.functions.support import (
    InputProblemError,
    Records,
    Vector,
    is_number,
    need,
    numbers,
)

if TYPE_CHECKING:
    from numpy.typing import NDArray

RETURNS = {
    "clusters": ["cluster", "size", "share"],
    "elbow": ["clusters", "spread_left", "chosen"],
    "rows": ["cluster"],
}

type Encoding = Literal["scale", "log", "ordinal", "one_hot"]

SEED = 32
# The curve and the overlap check need the shape of the data, not every row.
CURVE_ROWS, OVERLAP_ROWS = 20_000, 2_000
MOST_LABELS = 50
OVERLAPPING = 0.25


def evened(matrix: Vector) -> Vector:
    """Centered, with a total spread of one, so every column counts the same however encoded."""
    centered = matrix - matrix.mean(axis=0)
    total = float(np.sqrt((centered**2).mean(axis=0).sum()))
    return centered / total if total > 0 else centered


def encoded(data: pd.DataFrame, column: str, how: Encoding, order: list[str] | None) -> Vector:
    """One column as the numbers k-means measures distance with."""
    if how == "scale":
        return evened(numbers(data, column)[:, None])
    if how == "log":
        values = numbers(data, column)
        if values.min() < 0:
            msg = f"{column} has negative values, so it can't be encoded as log. Use scale."
            raise InputProblemError(msg)
        return evened(np.log1p(values)[:, None])
    labels = data[column].astype(str)
    if how == "ordinal":
        places = {label: place for place, label in enumerate(order or [])}
        unknown = sorted(set(labels) - set(places))
        if unknown:
            msg = f"Give the order of {column} in orders. It has no place for {unknown[:5]}."
            raise InputProblemError(msg)
        return evened(np.array([[places[label]] for label in labels], dtype=np.float64))
    if labels.nunique() > MOST_LABELS:
        msg = f"{column} has more than {MOST_LABELS} values. Group them, or leave it out."
        raise InputProblemError(msg)
    return evened(
        np.column_stack([np.where(labels == label, 1.0, 0.0) for label in sorted(labels.unique())])
    )


def grouped(matrix: Vector, k: int) -> tuple[NDArray[np.int32], float]:
    """The cluster of each row, and how spread out the clusters still are."""
    model = KMeans(n_clusters=k, random_state=SEED, n_init=5)
    return model.fit_predict(matrix), model.inertia_


def elbow_of(spreads: list[float]) -> int:
    """The number of groups where the curve bends most: the furthest from its two ends' line."""
    if len(spreads) == 1 or spreads[0] <= 0:
        return 1
    curve = np.asarray(spreads)
    drop = curve[0] - curve[-1]
    if drop <= 0:
        return 1
    across = np.linspace(0, 1, len(curve))
    down = (curve[0] - curve) / drop
    return int(np.argmax(down - across)) + 1


def run(
    data: pd.DataFrame,
    columns: list[str],
    encodings: dict[str, Encoding] | None = None,
    orders: dict[str, list[str]] | None = None,
    k: int | None = None,
    most: int = 10,
) -> dict[str, object]:
    """Group the rows.

    Args:
        data: One row per thing to group.
        columns: What makes rows alike. Leave out names and IDs.
        encodings: How to encode a column, when not scale for numbers and one_hot for text.
        orders: The values of each ordinal column, lowest first.
        k: The number of groups. Taken from the elbow when left out.
        most: The most groups the elbow tries.
    """
    need(data, *columns, *(encodings or {}))
    if not columns:
        msg = "Choose at least one column."
        raise InputProblemError(msg)
    whole = data[columns].notna().all(axis=1)
    used = data[whole]
    parts = [
        encoded(
            used,
            column,
            (encodings or {}).get(column, "scale" if is_number(data, column) else "one_hot"),
            (orders or {}).get(column),
        )
        for column in columns
        if len(used)
    ]
    matrix: Vector = np.column_stack(parts) if parts else np.empty((0, 1))
    different = len(np.unique(matrix, axis=0))
    if different <= 1 or (k is not None and not 1 <= k <= different):
        msg = f"There are {different} different rows to group, which is too few."
        raise InputProblemError(msg)
    pick = np.random.default_rng(SEED).permutation(len(matrix))
    sample = matrix[pick[:CURVE_ROWS]]
    top = min(max(most, k or 1), len(np.unique(sample, axis=0)))
    spreads = [grouped(sample, count)[1] for count in range(1, top + 1)]
    chosen = k or elbow_of(spreads)
    labels, _ = grouped(matrix, chosen)
    # Name the largest cluster 1, so names don't depend on where k-means started.
    size_order = np.argsort(-np.bincount(labels, minlength=chosen), kind="stable")
    names = np.empty(chosen, dtype=np.int64)
    names[size_order] = np.arange(1, chosen + 1)
    rows = data.copy()
    rows["cluster"] = pd.Series([f"Cluster {name}" for name in names[labels]], index=used.index)
    warnings: list[str] = []
    if not whole.all():
        warnings.append(f"{int((~whole).sum())} rows have a missing value, so no cluster.")
    near = pick[:OVERLAP_ROWS]
    scored = 1 < len(np.unique(labels[near])) < len(near)
    if scored and silhouette_score(matrix[near], labels[near]) < OVERLAPPING:
        warnings.append("The clusters overlap a lot, so treat them as a rough guide.")
    return {
        "summary": f"The rows fall into {chosen} clusters.",
        "warnings": warnings,
        "clusters": described(rows[whole], columns),
        "elbow": pd.DataFrame(
            {
                "clusters": range(1, len(spreads) + 1),
                "spread_left": [spread / max(spreads[0], 1e-12) for spread in spreads],
                "chosen": [count == chosen for count in range(1, len(spreads) + 1)],
            }
        ),
        "rows": rows,
    }


def described(rows: pd.DataFrame, columns: list[str]) -> pd.DataFrame:
    """Each cluster's size, its average for each number, and its most common text."""
    lines: Records = []
    for number in range(1, int(rows["cluster"].nunique()) + 1):
        name = f"Cluster {number}"
        inside = rows.loc[rows["cluster"].eq(name)]
        line: dict[str, object] = {
            "cluster": name,
            "size": len(inside),
            "share": len(inside) / len(rows),
        }
        for column in columns:
            if is_number(rows, column):
                line[column] = float(numbers(inside, column).mean())
            else:
                line[column] = str(inside[column].astype(str).value_counts().index[0])
        lines.append(line)
    return pd.DataFrame(lines)
