"""The trend estimate is the median of *all* eligible pairs, in observation units."""

from statistics import median

import numpy as np
import pytest
from dipper_data_core.statistics.slope import sen_slope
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
