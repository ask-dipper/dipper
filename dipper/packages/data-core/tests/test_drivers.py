"""Check categorical customer effects against the full one-hot Mann-Whitney test."""

import pytest
from dipper_data_core.statistics import INVALID, analyze, answer
from dipper_data_core.statistics.schema import Request
from scipy import stats


def _request(channels: list[str], selected: int) -> Request:
    return Request(
        method="drivers",
        rows=[{"group": i < selected, "channel": value} for i, value in enumerate(channels)],
        group="group",
        group_value=True,
        traits=["channel", "group"],
    )


@pytest.mark.parametrize(
    ("channels", "selected"),
    [
        (["yes"] * 30 + ["no"] * 30, 30),
        (["left", "right"] * 120, 80),
        (["web"] * 31 + ["shop", "web", "other"] * 21 + ["rare"], 31),
        ([str((n * 47 + n // 3) % 50) for n in range(1063)], 860),
    ],
)
def test_categorical_drivers_match_scipy(channels: list[str], selected: int) -> None:
    result = analyze(_request(channels, selected))
    expected: dict[str, tuple[float, float]] = {}
    for label in sorted(set(channels)):
        values = [float(value == label) for value in channels]
        test = stats.mannwhitneyu(values[:selected], values[selected:])
        effect = 2 * float(test.statistic) / (selected * (len(channels) - selected)) - 1
        expected[f"channel={label}"] = effect, float(test.pvalue)
    rows = result.table.rows
    assert [row["trait"] for row in rows] == sorted(
        expected, key=lambda name: abs(expected[name][0]), reverse=True
    )
    previous = 0.0
    for rank, row in enumerate(sorted(rows, key=lambda row: expected[str(row["trait"])][1])):
        effect, p_value = expected[str(row["trait"])]
        assert row["effect"] == effect
        assert row["p_value"] == p_value
        previous = min(1.0, max(previous, p_value * (len(expected) - rank)))
        assert row["p_adjusted"] == previous


def test_a_single_category_sets_no_group_apart() -> None:
    result = analyze(_request(["same"] * 60, 30))
    assert result.verdict == "No trait clearly sets this group apart."
    assert [(row["effect"], row["p_value"]) for row in result.table.rows] == [(0, 1)]


def test_too_many_categories_keep_the_generic_error() -> None:
    assert answer(_request([str(n) for n in range(60)], 30).model_dump_json()) == INVALID
