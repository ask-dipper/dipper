"""The trend estimate is the median of *all* eligible pairs, in observation units."""

from collections import Counter
from statistics import median

import numpy as np
import pytest
from dipper_data_core.statistics.slope import seasonal_score, sen_residuals, sen_slope
from scipy import stats


@pytest.mark.parametrize("length", [8, 9, 10, 23, 97])
@pytest.mark.parametrize("period", [1, 2, 3, 7])
def test_slope_pools_pairs_including_ties_and_incomplete_seasons(length: int, period: int) -> None:
    values = np.random.default_rng(42).integers(-8, 9, length).astype(np.float64)
    original = values.copy()
    expected = median(
        (float(values[j]) - float(values[i])) / (j - i)
        for i in range(length)
        for j in range(i + period, length, period)
    )
    assert sen_slope(values, period) == expected
    if period == 1:
        assert expected == stats.theilslopes(values).slope
    np.testing.assert_array_equal(values, original)


def test_slope_uses_the_actual_distance_and_preserves_the_input_order() -> None:
    values = np.arange(30, dtype=np.float64)[::-2]
    assert sen_slope(values, 3) == -2.0
    assert sen_slope(np.ones(24), 7) == 0.0


@pytest.mark.parametrize("period", [0, -1, 5])
def test_refuses_input_without_a_pair(period: int) -> None:
    with pytest.raises(ValueError, match="at least one pair"):
        sen_slope(np.ones(5), period)


@pytest.mark.parametrize(("length", "period"), [(21, 7), (100, 7), (53, 4), (365, 52), (1096, 365)])
def test_seasonal_score_pools_only_within_season_pairs_and_tie_variances(
    length: int, period: int
) -> None:
    values = np.random.default_rng(14).integers(-3, 4, length).astype(np.float64)[::-1]
    original = values.copy()
    score = 0
    variances: list[float] = []
    for offset in range(period):
        group = [float(x) for x in values[offset::period]]
        n = len(group)
        for i, x in enumerate(group):
            score += sum((y > x) - (y < x) for y in group[i + 1 :])
        ties = sum(t * (t - 1) * (2 * t + 5) for t in Counter(group).values())
        variances.append((n * (n - 1) * (2 * n + 5) - ties) / 18)
    assert seasonal_score(values, period) == (score, sum(variances))
    np.testing.assert_array_equal(values, original)


@pytest.mark.parametrize("length", [8, 9, 10, 11, 50, 135])
def test_residuals_match_theil_sen_with_separate_medians(length: int) -> None:
    rng = np.random.default_rng(23)
    for values in (
        rng.normal(size=length),
        rng.integers(-4, 5, length).astype(np.float64),
        np.full(length, 3.5),
        np.arange(length, dtype=np.float64)[::-1],
    ):
        original = values.copy()
        line = stats.theilslopes(values)
        expected = values - (float(line.intercept) + float(line.slope) * np.arange(length))
        np.testing.assert_array_equal(sen_residuals(values), expected)
        np.testing.assert_array_equal(values, original)
