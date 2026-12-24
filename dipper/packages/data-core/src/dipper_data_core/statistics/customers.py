"""Customer clustering, returning only safe group summaries."""

from typing import TYPE_CHECKING

import numpy as np
from sklearn.cluster import KMeans
from sklearn.metrics import pairwise_distances, silhouette_score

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
    from numpy.typing import NDArray

    from dipper_data_core.statistics.schema import Request, Result, Row

MIN_GROUPS, MAX_GROUPS = 2, 8
SILHOUETTE_SAMPLE = 2000
DISTINCT = 0.5


def _features(request: Request) -> tuple[list[str], Vector]:
    columns = [trait_values(request.rows, trait) for trait in request.traits]
    if not columns:
        msg = "Choose at least one customer trait."
        raise ValueError(msg)
    width = sum(len(c.labels) if isinstance(c, Categories) else 1 for c in columns)
    matrix = np.zeros((len(request.rows), width))
    names: list[str] = []
    for trait, column in zip(request.traits, columns, strict=True):
        if isinstance(column, Categories):
            # One write per customer, instead of scanning every value again for each label.
            positions = {label: i for i, label in enumerate(column.labels, start=len(names))}
            matrix[np.arange(len(request.rows)), [positions[v] for v in column.values]] = 1
            names.extend(f"{trait}={label}" for label in column.labels)
        else:
            matrix[:, len(names)] = column
            names.append(trait)
    return names, matrix


def _standardize(matrix: Vector) -> Vector:
    # Rounding can leave a constant column a tiny deviation, which scaling would blow up to 1.
    constant = np.ptp(matrix, axis=0) == 0
    standardized = matrix - matrix.mean(axis=0)
    standardized[:, constant] = 0
    standardized /= np.where(constant, 1.0, matrix.std(axis=0))
    return standardized


def _maximum_groups(standardized: Vector) -> int:
    # Eight distinct rows suffice. A uniform prefix tells us nothing about later customers.
    if len(standardized) > SILHOUETTE_SAMPLE:
        prefix = standardized[:SILHOUETTE_SAMPLE]
        if len(np.unique(prefix, axis=0)) >= MAX_GROUPS:
            return MAX_GROUPS
    return min(MAX_GROUPS, len(np.unique(standardized, axis=0)))


def _grouping(standardized: Vector) -> tuple[float, NDArray[np.int32] | None]:
    maximum = _maximum_groups(standardized)
    if maximum < MIN_GROUPS:
        return -1.0, None
    # Match silhouette_score's seeded permutation, even when the whole population fits.
    # Only labels change between candidates. The sample's distances stay the same.
    sample = np.random.RandomState(SEED).permutation(len(standardized))[:SILHOUETTE_SAMPLE]
    distances = pairwise_distances(standardized[sample])
    best_score, best_labels = -1.0, None
    for k in range(MIN_GROUPS, maximum + 1):
        labels = KMeans(n_clusters=k, random_state=SEED, n_init=10).fit_predict(standardized)
        if len(np.unique(labels[sample])) < MIN_GROUPS:
            # The sample missed every customer of a tiny group, which leaves nothing to score.
            continue
        score = silhouette_score(distances, labels[sample], metric="precomputed")
        if score > best_score:
            best_score, best_labels = score, labels
    return best_score, best_labels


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
    if len(request.rows) < MIN_GROUPS * MIN_GROUP:
        return answer
    names, matrix = _features(request)
    standardized = _standardize(matrix)
    best_score, best_labels = _grouping(standardized)
    if best_labels is None:
        answer.verdict = "These traits don't split customers into separate groups."
        return answer
    varies = standardized.any(axis=0)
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
            ranked = np.argsort(np.abs(effects))[::-1]
            top = ranked[varies[ranked]][:3]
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
