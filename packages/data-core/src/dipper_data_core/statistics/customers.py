"""Customer clustering and ranked group differences, returning only safe group summaries."""

from dataclasses import dataclass
from typing import TYPE_CHECKING

import numpy as np
from scipy import stats
from sklearn.cluster import KMeans
from sklearn.metrics import silhouette_score

from dipper_data_core.statistics.common import (
    CAUSATION,
    MIN_GROUP,
    SEED,
    SIGNIFICANCE,
    Vector,
    about,
    evidence,
    numbers,
    result,
    table,
    trait_words,
)
from dipper_data_core.statistics.schema import Evidence

if TYPE_CHECKING:
    from dipper_data_core.statistics.schema import Request, Result, Row

MAX_GROUPS = 8
SILHOUETTE_SAMPLE = 2000
MAX_CATEGORIES = 50
DISTINCT = 0.5


def _features(request: Request) -> tuple[list[str], Vector]:
    names: list[str] = []
    columns: list[Vector] = []
    for trait in request.traits:
        values = [row.get(trait) for row in request.rows]
        if all(isinstance(value, str) for value in values):
            categories = sorted({str(value) for value in values})
            if len(categories) > MAX_CATEGORIES:
                msg = "Categorical traits may have at most 50 values; customer keys are not traits."
                raise ValueError(msg)
            for category in categories:
                names.append(f"{trait}={category}")
                columns.append(np.asarray([float(value == category) for value in values]))
        else:
            names.append(trait)
            columns.append(numbers(request.rows, trait))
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


def drivers(request: Request) -> Result:
    """Rank rank-biserial effects with Holm family-wise p-value correction."""
    answer = result(
        request,
        "Rank-biserial effects, Mann-Whitney U, Holm correction",
        "The group or everyone else is too small to describe: each needs at least 30 customers.",
    )
    answer.warnings.append(CAUSATION)
    selected = np.asarray(
        [row.get(request.group) == request.group_value for row in request.rows], dtype=np.bool_
    )
    sizes = int(selected.sum()), int((~selected).sum())
    if min(sizes) < MIN_GROUP:
        return answer
    # The defining trait is tautological and must not be ranked as a driver.
    traits = [trait for trait in request.traits if trait != request.group]
    names, matrix = _features(request.model_copy(update={"traits": traits}))
    effects: list[Effect] = []
    for i, name in enumerate(names):
        test = stats.mannwhitneyu(matrix[selected, i], matrix[~selected, i])
        effect = 2 * float(test.statistic) / (sizes[0] * sizes[1]) - 1
        effects.append(Effect(name, effect, float(test.pvalue)))
    previous = 0.0
    for rank, item in enumerate(sorted(effects, key=lambda item: item.p_value)):
        previous = min(1.0, max(previous, item.p_value * (len(effects) - rank)))
        item.adjusted = previous
    effects.sort(key=lambda item: abs(item.effect), reverse=True)
    rows: list[Row] = [
        {
            "trait": item.name,
            "effect": item.effect,
            "p_value": item.p_value,
            "p_adjusted": item.adjusted,
        }
        for item in effects
    ]
    answer.method.settings = {
        "tests": len(rows),
        "group_size": sizes[0],
        "others_size": sizes[1],
        "correction": "Holm",
    }
    if len(rows) > 1:
        answer.warnings.append(
            f"{len(rows)} traits were checked, so each had to pass a higher bar to count as clear."
        )
    answer.method.notes.append(
        "p-values use the Holm correction, which allows for testing many traits at once."
    )
    if effects:
        answer.strength, answer.confidence = evidence(
            "Largest rank-biserial effect",
            effects[0].effect,
            effects[0].adjusted,
            ("Clear difference", "No clear difference"),
        )
        answer.verdict = _apart(effects)
    answer.table = table(rows)
    return answer


@dataclass
class Effect:
    """A numeric test result before encoding it as a table row."""

    name: str
    effect: float
    p_value: float
    adjusted: float = 1.0


def _apart(effects: list[Effect]) -> str:
    """What sets the group apart most, and how many traits clearly differ."""
    count = len(effects)
    clear = sum(item.adjusted < SIGNIFICANCE for item in effects)
    top = effects[0]
    if top.adjusted >= SIGNIFICANCE:
        return (
            "No trait clearly sets this group apart."
            if clear == 0
            else f"{clear} of {count} traits clearly differ, but not the one that differs most."
        )
    more = top.effect > 0
    how = (
        f"it is {'more' if more else 'less'} common in this group"
        if "=" in top.name
        else f"this group is {'higher' if more else 'lower'} than everyone else"
    )
    return (
        f"The biggest difference is {trait_words(top.name)}: {how}. "
        f"{clear} of {count} traits {'shows' if clear == 1 else 'show'} a clear difference."
    )
