"""Check Dipper's ranking tests against SciPy, including exact tests and ties."""

import numpy as np
import pytest
from dipper_data_core.statistics import INVALID, analyze, answer
from dipper_data_core.statistics.ranks import mann_whitney
from dipper_data_core.statistics.schema import Request
from scipy import signal, stats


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


@pytest.mark.parametrize("lag", [-3, 0, 5])
def test_spearman_matches_scipy_after_detrending_and_lag(lag: int) -> None:
    left = np.arange(83, dtype=np.float64) % 9
    right = np.random.default_rng(11).normal(size=len(left))
    request = Request(
        method="correlate",
        rows=[{"x": float(x), "y": float(y)} for x, y in zip(left, right, strict=True)],
        value="x",
        other="y",
        lag=lag,
    )
    actual = analyze(request)
    count = len(left) - abs(lag)
    a = signal.detrend(left)[max(-lag, 0) :][:count]
    b = signal.detrend(right)[max(lag, 0) :][:count]
    expected = stats.spearmanr(a, b)
    assert actual.table.rows == [
        {"x_residual": float(x), "y_residual": float(y)} for x, y in zip(a, b, strict=True)
    ]
    assert actual.strength.value == expected.statistic
    assert actual.confidence.p_value == expected.pvalue


@pytest.mark.parametrize("length", [8, 33, 34, 90])
def test_ordinary_trend_matches_kendall_with_and_without_exact_tests(length: int) -> None:
    ordered = np.arange(length, dtype=np.float64)
    swapped = ordered.copy()
    swapped[1], swapped[2] = swapped[2], swapped[1]
    for values in (
        ordered,
        swapped[::-1],
        ordered % 7,
        np.random.default_rng(41).permutation(ordered),
    ):
        request = Request(method="trend", rows=[{"x": float(x)} for x in values], value="x")
        result = analyze(request)
        assert result.confidence.p_value == stats.kendalltau(ordered, values).pvalue
