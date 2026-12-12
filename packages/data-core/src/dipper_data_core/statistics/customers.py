"""Customer clustering, returning only safe group summaries."""

from typing import TYPE_CHECKING

import numpy as np
from sklearn.cluster import KMeans
from sklearn.metrics import silhouette_score

from dipper_data_core.statistics.common import (
    MIN_GROUP,
    SEED,
    Categories,
    Vector,
    about,
    result,
    table,
    trait_values,
    trait_words,
)
from dipper_data_core.statistics.schema import Evidence

if TYPE_CHECKING:
    from dipper_data_core.statistics.schema import Request, Result, Row

MAX_GROUPS = 8
SILHOUETTE_SAMPLE = 2000
DISTINCT = 0.5


def _features(request: Request) -> tuple[list[str], Vector]:
    names: list[str] = []
    columns: list[Vector] = []
    for trait in request.traits:
        column = trait_values(request.rows, trait)
        if isinstance(column, Categories):
            for category in column.labels:
                names.append(f"{trait}={category}")
                columns.append(np.asarray([float(value == category) for value in column.values]))
        else:
            names.append(trait)
            columns.append(column)
    if not columns:
        msg = "Choose at least one customer trait."
        raise ValueError(msg)
    return names, np.column_stack(columns)


def _standardize(matrix: Vector) -> Vector:
    scale = matrix.std(axis=0)
    return (matrix - matrix.mean(axis=0)) / np.where(scale == 0, 1.0, scale)


def _described(name: str, average: float, *, above: bool) -> str:
    """A group's trait against all customers: its average, or the share who have it."""
    size = (
        f"{average:.0%} {trait_words(name)}"
        if "=" in name
        else (f"{trait_words(name)} {about(average)}")
    )
    return f"{size} ({'above' if above else 'below'} average)"


def cluster(request: Request) -> Result:
    """Choose 2 to 8 k-means groups by a repeatable silhouette sample."""
    answer = result(
        request,
        "Standardized k-means selected by silhouette",
        "There aren't enough customers to find groups: it takes at least 60.",
    )
    if len(request.rows) < 2 * MIN_GROUP:
        return answer
    names, matrix = _features(request)
    standardized = _standardize(matrix)
    maximum = min(MAX_GROUPS, len(np.unique(standardized, axis=0)))
    best_score, best_labels = -1.0, None
    for k in range(2, maximum + 1):
        labels = KMeans(n_clusters=k, random_state=SEED, n_init=10).fit_predict(standardized)
        score = float(
            silhouette_score(
                standardized,
                labels,
                sample_size=min(SILHOUETTE_SAMPLE, len(matrix)),
                random_state=SEED,
            )
        )
        if score > best_score:
            best_score, best_labels = score, labels
    if best_labels is None:
        answer.verdict = "These traits don't split customers into separate groups."
        return answer
    rows: list[Row] = []
    for label in sorted({int(value) for value in best_labels}):
        selected = best_labels == label
        count = int(selected.sum())
        row: Row = {"group": f"Group {label + 1}", "customers": count}
        if count < MIN_GROUP:
            row["description"] = "Too small to describe"
        else:
            averages = matrix[selected].mean(axis=0)
            effects = standardized[selected].mean(axis=0)
            top = np.argsort(np.abs(effects))[::-1][:3]
            row["description"] = "; ".join(
                _described(names[int(i)], float(averages[i]), above=bool(effects[i] > 0))
                for i in top
            )
        rows.append(row)
    answer.method.settings = {
        "groups": len(rows),
        "seed": SEED,
        "n_init": 10,
        "silhouette_sample": min(SILHOUETTE_SAMPLE, len(matrix)),
        "categorical_encoding": "one-hot",
        "standardization": "mean 0, variance 1",
    }
    distinct = best_score >= DISTINCT
    answer.strength = Evidence(label="Silhouette score", value=best_score)
    answer.confidence = Evidence(label="Distinct groups" if distinct else "Overlapping groups")
    answer.verdict = f"Customers fall into {len(rows)} groups." + (
        "" if distinct else " The groups overlap, so treat them as a rough guide."
    )
    answer.method.notes.append(
        "Groups are found by how alike customers are across the chosen traits, with every trait "
        "put on the same scale. This describes the customers and is not a statistical test."
    )
    answer.table = table(rows)
    return answer
