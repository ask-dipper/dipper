"""Checked answers for fixed statistics methods, including refusal and privacy boundaries."""

import math

import numpy as np
import pytest
from dipper_data_core.statistics import analyze
from dipper_data_core.statistics.schema import Request, Result, Row
from dipper_data_core.statistics.seasons import with_seasons


def test_trend_reports_sens_slope_and_refuses_short_series() -> None:
    result = analyze(
        Request(
            method="trend",
            rows=[{"value": 3 * n + 4} for n in range(16)],
            value="value",
            value_title="Orders",
            unit="week",
        )
    )
    assert result.strength.value == pytest.approx(3)
    assert result.confidence.p_value is not None
    assert result.confidence.p_value < 0.01
    assert result.label == "Analysis"
    assert result.verdict == "Orders grew by about 3 per week."
    assert result.confidence.label == "Clear trend"
    short = analyze(Request(method="trend", rows=[{"value": n} for n in range(7)], value="value"))
    assert short.strength.value is None
    assert "enough" in short.verdict
    assert short.confidence.label == "Not enough data"


def test_trend_reports_no_clear_trend_for_a_flat_series() -> None:
    flat = analyze(Request(method="trend", rows=[{"value": 5.0}] * 16, value="value"))
    assert flat.verdict == "This showed no clear trend."
    assert flat.confidence.label == "No clear trend"


def test_seasonal_confidence_corrects_for_ties_within_each_season() -> None:
    # [1, 1, 2, 3] has five rises. [10, 10, 10, 8] has three falls.
    # Their tie-corrected variances are 138/18 and 90/18. Correct the score of 2 by one.
    rows: list[Row] = [{"value": n} for n in (1, 10, 1, 10, 2, 10, 3, 8)]
    result = analyze(Request(method="trend", rows=rows, value="value", seasons=[2]))
    expected = math.erfc(1 / math.sqrt(2 * (138 + 90) / 18))
    assert result.confidence.p_value == pytest.approx(expected)
    assert result.strength.value == 0


def test_correlate_detrends_and_warns_about_causation() -> None:
    rows: list[Row] = [{"a": n + (n % 3), "b": 4 * n + 2 * (n % 3)} for n in range(40)]
    result = analyze(
        Request(
            method="correlate",
            rows=rows,
            value="a",
            other="b",
            value_title="Ad spend",
            other_title="Orders",
        )
    )
    assert result.strength.value == pytest.approx(1)
    assert result.verdict == "Ad spend and Orders tend to move together, and the link is strong."
    assert result.confidence.label == "Strong link"
    assert result.warnings == ["A link doesn't show that one causes the other."]
    constant = analyze(
        Request(
            method="correlate", rows=[{"a": 1, "b": n} for n in range(20)], value="a", other="b"
        )
    )
    assert constant.strength.value is None


def test_comparison_is_repeatable_and_has_a_bootstrap_interval() -> None:
    request = Request(
        method="compare",
        rows=[{"value": n + 10} for n in range(30)],
        baseline=[{"value": n} for n in range(30)],
        value="value",
    )
    result = analyze(request)
    assert result == analyze(request)
    assert result.strength.value == pytest.approx(10)
    lower, upper = result.table.rows[0]["lower"], result.table.rows[0]["upper"]
    assert isinstance(lower, float)
    assert isinstance(upper, float)
    assert lower < 10 < upper


def test_weekly_anomaly_finds_planted_spike() -> None:
    noise = np.random.default_rng(32).normal(0, 1, 140)
    rows: list[Row] = [
        {"value": float(noise[n]) + 100 + 10 * (n % 7) + n / 10 + (100 if n == 70 else 0)}
        for n in range(140)
    ]
    result = analyze(
        Request(
            method="anomaly",
            rows=rows,
            value="value",
            seasons=[7],
            value_title="Orders",
            unit="day",
        )
    )
    assert result.table.rows[70]["unusual"] is True
    count = sum(row["unusual"] is True for row in result.table.rows)
    assert count < 10
    assert result.verdict == f"{count} of 140 days were unusual for Orders."
    assert result.confidence.label == f"{count} unusual"
    assert result.warnings == []


def test_anomaly_invents_no_season_for_monthly_or_yearly_data() -> None:
    noise = np.random.default_rng(32).normal(0, 1, 30)
    monthly: list[Row] = [
        {"value": float(noise[n]) + 100 + 2 * n + (60 if n == 15 else 0)} for n in range(30)
    ]
    result = analyze(Request(method="anomaly", rows=monthly, value="value", candidate_seasons=[12]))
    assert result.method.settings["seasons"] == "none"
    assert result.method.settings["minimum"] == 8
    assert "STL" not in result.method.name
    assert [n for n, row in enumerate(result.table.rows) if row["unusual"] is True] == [15]
    yearly: list[Row] = [{"value": 10.0 * n + (200 if n == 6 else 0)} for n in range(12)]
    result = analyze(Request(method="anomaly", rows=yearly, value="value"))
    assert result.method.settings["seasons"] == "none"
    assert [n for n, row in enumerate(result.table.rows) if row["unusual"] is True] == [6]
    short = analyze(Request(method="anomaly", rows=yearly[:7], value="value"))
    assert "enough" in short.verdict


def test_daily_anomaly_keeps_the_week_when_no_season_is_confirmed() -> None:
    rows: list[Row] = [{"value": float(n % 5)} for n in range(14)]
    result = analyze(
        Request(method="anomaly", rows=rows, value="value", candidate_seasons=[7, 365])
    )
    assert result.method.settings["seasons"] == "7"
    assert result.method.settings["minimum"] == 21
    assert "enough" in result.verdict


def test_clusters_and_drivers_return_summaries_without_customer_keys() -> None:
    rows: list[Row] = [
        {
            "key": f"customer-{n}",
            "orders": 1 + n / 60 + (30 if n >= 60 else 0),
            "channel": "web" if n < 60 else "pos",
        }
        for n in range(120)
    ]
    result = analyze(Request(method="cluster", rows=rows, traits=["orders", "channel"]))
    assert result.method.settings["groups"] == 2
    assert len(result.table.rows) == 2
    assert "customer-" not in result.model_dump_json()
    assert "standardized" not in result.model_dump_json()
    assert result.verdict == "Customers fall into 2 groups."
    assert result.confidence.label == "Distinct groups"
    drivers = analyze(
        Request(
            method="drivers",
            rows=rows,
            traits=["orders", "channel"],
            group="channel",
            group_value="pos",
        )
    )
    assert drivers.table.rows[0]["trait"] == "orders"
    adjusted = drivers.table.rows[0]["p_adjusted"]
    assert isinstance(adjusted, float)
    assert adjusted < 0.01
    assert drivers.verdict == (
        "The biggest difference is orders: this group is higher than everyone else. "
        "1 of 1 traits shows a clear difference."
    )
    assert drivers.confidence.label == "Clear difference"
    assert "Holm" not in " ".join(drivers.warnings)
    small = analyze(
        Request(
            method="drivers", rows=rows[:70], traits=["orders"], group="channel", group_value="pos"
        )
    )
    assert small.table.rows == []
    assert "small" in small.verdict


def test_missing_values_are_not_imputed_and_seasons_need_three_cycles() -> None:
    result = analyze(
        Request(method="trend", rows=[{"value": n} for n in range(20)], value="value", seasons=[7])
    )
    assert result.strength.value is None
    with pytest.raises(ValueError, match="finite"):
        analyze(Request(method="trend", rows=[{"value": None}], value="value"))


def test_lag_aligns_the_second_series_after_the_first() -> None:
    noise = np.random.default_rng(32).normal(size=100)
    rows: list[Row] = [
        {"a": float(noise[n]), "b": float(noise[n - 1]) if n else 0} for n in range(100)
    ]
    result = analyze(Request(method="correlate", rows=rows, value="a", other="b", lag=1))
    assert result.strength.value is not None
    assert result.strength.value > 0.99
    assert result.method.points == 99


def test_auto_season_detection_and_small_cluster_suppression() -> None:
    rows: list[Row] = [{"value": 100 * (n % 7) + n} for n in range(84)]
    result = analyze(Request(method="trend", rows=rows, value="value", candidate_seasons=[7, 365]))
    assert result.method.settings["season"] == 7
    assert result.strength.value == pytest.approx(1)
    customers: list[Row] = [{"value": n / 1000} for n in range(60)]
    customers.append({"value": 1000})
    grouped = analyze(Request(method="cluster", rows=customers, traits=["value"]))
    small = [row for row in grouped.table.rows if row["customers"] == 1]
    assert small == [
        {"group": small[0]["group"], "customers": 1, "description": "Too small to describe"}
    ]


def _weeks(values: list[float]) -> list[Row]:
    return [{"value": value} for value in values]


def test_verdicts_are_plain_sentences_with_the_method_kept_apart() -> None:
    noise = np.random.default_rng(32).normal(0, 400, 32)
    unclear = analyze(
        Request(
            method="compare",
            rows=_weeks([5000 + float(n) for n in noise[:16]]),
            baseline=_weeks([4900 + float(n) for n in noise[16:]]),
            value="value",
            value_title="Net revenue",
        )
    )
    assert unclear.confidence.label == "Could be chance"
    assert unclear.verdict.startswith("Net revenue averaged ")
    assert "but the difference could be chance." in unclear.verdict
    assert "The real difference is likely between " in unclear.verdict
    for jargon in ("bootstrap", "mean", "p =", "interval"):
        assert jargon not in unclear.verdict
    assert unclear.warnings == []
    assert any("independent" in note for note in unclear.method.notes)
    clear = analyze(
        Request(
            method="compare",
            rows=_weeks([float(n) + 1200 for n in range(30)]),
            baseline=_weeks([float(n) for n in range(30)]),
            value="value",
        )
    )
    assert clear.confidence.label == "Clear difference"
    assert clear.verdict.startswith("The average was 1,200 higher, and the difference is unlikely")


def test_compare_says_so_when_the_average_and_the_rank_test_disagree() -> None:
    noise = np.random.default_rng(32).normal(0, 5, 80)
    current = [80 + float(n) for n in noise[:40]]
    baseline = [100 + float(n) for n in noise[40:]]

    def compared(now: list[float], before: list[float]) -> Result:
        return analyze(
            Request(
                method="compare",
                rows=_weeks(now),
                baseline=_weeks(before),
                value="value",
                value_title="Net revenue",
            )
        )

    for now, before, words in (
        ([*current, 9000.0], baseline, ("higher", "lower")),
        (baseline, [*current, 9000.0], ("lower", "higher")),
    ):
        result = compared(now, before)
        assert result.confidence.p_value is not None
        assert result.confidence.p_value < 0.05
        assert result.confidence.label == "Measures disagree"
        assert "unlikely to be chance" not in result.verdict
        average, typical = words
        assert f" {average}, but its values tended to be {typical}, " in result.verdict
        assert "the two measures disagree" in result.verdict
    agreed = compared(current, baseline)
    assert agreed.confidence.label == "Clear difference"
    assert "and the difference is unlikely to be chance." in agreed.verdict


@pytest.mark.parametrize("count", [30, 52, 365])
def test_large_flat_or_straight_series_have_no_link_or_season(count: int) -> None:
    pairs = (
        ([1e6] * count, [2e6] * count),
        ([3e8] * count, [1e9] * count),
        ([1e6 + 1000.0 * n for n in range(count)], [5e6 + 300.0 * n for n in range(count)]),
    )
    for left, right in pairs:
        rows: list[Row] = [{"a": a, "b": b} for a, b in zip(left, right, strict=True)]
        result = analyze(Request(method="correlate", rows=rows, value="a", other="b"))
        assert result.strength.value is None
        assert "no link to find" in result.verdict
        for value in ("a", "b"):
            trend = Request(method="trend", rows=rows, value=value, candidate_seasons=[7])
            assert with_seasons(trend).seasons == []


def test_small_real_changes_on_a_large_level_are_still_tested() -> None:
    rows: list[Row] = [{"a": 1e9 + n % 7, "b": 2e9 + 2.0 * (n % 7)} for n in range(84)]
    result = analyze(Request(method="correlate", rows=rows, value="a", other="b"))
    assert result.confidence.label == "Strong link"
    trend = Request(method="trend", rows=rows, value="a", candidate_seasons=[7])
    assert with_seasons(trend).seasons == [7]
