"""Ranking tests used by comparisons and numeric customer drivers."""

import numpy as np
import pytest
from dipper_data_core.statistics import INVALID, answer
from dipper_data_core.statistics.ranks import mann_whitney
from dipper_data_core.statistics.schema import Request
from scipy import stats


@pytest.mark.parametrize(("left", "right"), [(8, 8), (8, 31), (9, 11), (30, 113), (1234, 555)])
def test_mann_whitney_matches_scipy(left: int, right: int) -> None:
    rng = np.random.default_rng(83)
    for values in (
        rng.normal(size=left + right),
        rng.integers(-6, 7, size=left + right).astype(np.float64),
        np.arange(left + right, dtype=np.float64),
        np.array([-0.0, 0.0, -1.0, 1.0] * (left + right))[: left + right],
    ):
        before = values.copy()
        # Check both directions and non-contiguous slices.
        for a, b in ((values[:left], values[left:]), (values[left:][::-1], values[:left][::-1])):
            expected = stats.mannwhitneyu(a, b)
            assert mann_whitney(a, b) == (expected.statistic, expected.pvalue)
        np.testing.assert_array_equal(values, before)


def test_constant_numeric_columns_keep_the_generic_error() -> None:
    comparison = Request(method="compare", rows=[{"n": 4}] * 9, baseline=[{"n": 4}] * 12, value="n")
    drivers = Request(
        method="drivers",
        rows=[{"group": n < 30, "orders": 4} for n in range(60)],
        group="group",
        group_value=True,
        traits=["orders"],
    )
    for request in (comparison, drivers):
        assert answer(request.model_dump_json()) == INVALID
