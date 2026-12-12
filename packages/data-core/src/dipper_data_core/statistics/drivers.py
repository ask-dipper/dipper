"""Rank customer traits without expanding every category into a full column."""

from collections import Counter
from dataclasses import dataclass
from math import sqrt
from typing import TYPE_CHECKING

import numpy as np
import scipy

from dipper_data_core.statistics.common import (
    CAUSATION,
    MIN_GROUP,
    SIGNIFICANCE,
    Categories,
    evidence,
    normal_p_value,
    result,
    table,
    trait_values,
    trait_words,
)

if TYPE_CHECKING:
    from numpy.typing import NDArray

    from dipper_data_core.statistics.schema import Request, Result, Row


@dataclass
class Effect:
    """A numeric test result before encoding it as a table row."""

    name: str
    effect: float
    p_value: float
    adjusted: float = 1.0


def _categorical(
    trait: str, column: Categories, selected: NDArray[np.bool_], sizes: tuple[int, int]
) -> list[Effect]:
    totals = Counter(column.values)
    group = Counter(v for v, chosen in zip(column.values, selected, strict=True) if chosen)
    return [
        _binary_effect(f"{trait}={label}", group[label], totals[label], sizes)
        for label in column.labels
    ]


def _binary_effect(name: str, inside: int, total: int, sizes: tuple[int, int]) -> Effect:
    """The same two-sided Mann-Whitney U as SciPy for a one-hot column.

    Both groups have at least 30 customers, so SciPy always uses the normal approximation.
    Each pair contributes a win, a loss or a tie. The two tie blocks are the ones and zeros.
    """
    left, right = sizes
    n = left + right
    if total == n:
        # A constant indicator has zero variance and no finite test result.
        msg = "A categorical trait must have more than one value."
        raise ValueError(msg)
    pairs = left * right
    difference = inside * right - (total - inside) * left
    u = (pairs + difference) / 2
    ties = (total**3 - total) + ((n - total) ** 3 - (n - total))
    deviation = sqrt(pairs / 12 * ((n + 1) - ties / (n * (n - 1))))
    # Continuity correction moves U half a step toward its mean.
    z = max(0.0, abs(u - pairs / 2) - 0.5) / deviation
    return Effect(name, 2 * u / pairs - 1, normal_p_value(z))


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
    if not traits:
        msg = "Choose at least one customer trait."
        raise ValueError(msg)
    effects: list[Effect] = []
    for trait in traits:
        column = trait_values(request.rows, trait)
        if isinstance(column, Categories):
            effects.extend(_categorical(trait, column, selected, sizes))
        else:
            test = scipy.stats.mannwhitneyu(column[selected], column[~selected])
            effect = 2 * float(test.statistic) / (sizes[0] * sizes[1]) - 1
            effects.append(Effect(trait, effect, float(test.pvalue)))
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
