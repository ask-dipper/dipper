"""trend and anomaly on series whose answer is known."""

import tracemalloc

import numpy as np
import pandas as pd
import pytest
from dipper_data_core.functions import series
from dipper_data_core.functions.support import InputProblemError, about
from function_runs import at, num, stats
from scipy.stats import kendalltau


def daily(values: object, **columns: object) -> pd.DataFrame:
    frame = pd.DataFrame({"sales": values, **columns})
    frame.insert(0, "day", pd.date_range("2026-01-01", periods=len(frame), freq="D"))
    return frame


def test_growth_is_found_with_its_size_despite_an_odd_day() -> None:
    rng = np.random.default_rng(7)
    values = 100 + 2.0 * np.arange(60) + rng.normal(0, 3, 60)
    values[30] = 5000
    result = stats("trend", daily(values), value="sales", time="day")
    trends = result.table("trends")
    assert at(trends, "direction", group="All") == "Growing"
    assert num(trends, "change_per_period", group="All") == pytest.approx(2, abs=0.1)
    assert result.summary.startswith("Sales is growing by about ")


def test_the_trend_test_agrees_with_scipys_without_ties_or_seasons() -> None:
    rng = np.random.default_rng(7)
    values = rng.normal(0, 1, 40) + 0.03 * np.arange(40)
    result = stats("trend", daily(values), value="sales", time="day", season_length=1)
    reference = kendalltau(np.arange(40), values, method="asymptotic").pvalue
    # Mann-Kendall takes one off the score for being whole, so it is a little more careful.
    assert num(result.table("trends"), "p_value", group="All") == pytest.approx(reference, rel=0.1)


def test_a_weekly_pattern_alone_is_not_growth() -> None:
    rng = np.random.default_rng(7)
    week = np.tile([10, 12, 13, 15, 30, 60, 55], 8) + rng.normal(0, 1, 56)
    trends = stats("trend", daily(week), value="sales", time="day").table("trends")
    assert at(trends, "direction", group="All") == "No clear trend"
    assert at(trends, "season_length", group="All") == 7


def test_each_product_gets_its_own_trend() -> None:
    up, flat = 50 + np.arange(30.0), np.tile([20.0, 22.0], 15)
    frame = pd.concat([daily(up, product="Tent"), daily(flat, product="Mug")])
    result = stats("trend", frame, value="sales", time="day", by="product")
    trends = result.table("trends")
    assert at(trends, "direction", group="Tent") == "Growing"
    assert at(trends, "direction", group="Mug") == "No clear trend"
    assert result.summary == "Of 2 groups, 1 is growing and 0 are shrinking."
    assert "2 trends were checked" in result.warnings


def test_a_short_series_says_so() -> None:
    trends = stats("trend", daily([1.0, 2.0, 3.0]), value="sales", time="day").table("trends")
    assert at(trends, "direction", group="All") == "Not enough data"


def test_a_group_with_a_missing_day_is_left_out_or_read_as_zero() -> None:
    full, gappy = daily(np.arange(20.0), product="Tent"), daily(np.arange(20.0), product="Mug")
    frame = pd.concat([full, gappy.drop(index=5)])
    asked = {"value": "sales", "time": "day", "by": "product"}
    left_out = stats("trend", frame, **asked)
    assert left_out.table("trends")["group"].tolist() == ["Tent"]
    assert "fill_missing" in left_out.warnings
    filled = stats("trend", frame, **asked, fill_missing=True)
    assert filled.table("trends")["group"].tolist() == ["Mug", "Tent"]


def test_a_repeated_day_names_the_way_out() -> None:
    frame = pd.concat([daily(np.arange(20.0)), daily(np.arange(20.0))])
    with pytest.raises(InputProblemError, match="Give the column that repeats as by"):
        stats("trend", frame, value="sales", time="day")


def test_a_spike_is_unusual_for_its_own_product_only() -> None:
    rng = np.random.default_rng(7)
    small, large = rng.normal(10, 1, 60), rng.normal(1000, 50, 60)
    small[40] = 60
    frame = pd.concat([daily(small, product="Mug"), daily(large, product="Tent")])
    points = stats("anomaly", frame, value="sales", time="day", by="product").table("points")
    unusual = points.loc[points["unusual"].astype(bool)]
    assert unusual["group"].tolist() == ["Mug"]
    assert unusual["day"].tolist() == [pd.Timestamp("2026-02-10")]


def test_a_busy_saturday_is_usual_and_a_quiet_one_is_not() -> None:
    rng = np.random.default_rng(7)
    week = np.tile([10.0, 12, 13, 15, 30, 60, 55], 10) + rng.normal(0, 1, 70)
    week[47] = 12
    points = stats("anomaly", daily(week), value="sales", time="day").table("points")
    assert np.flatnonzero(points["unusual"]).tolist() == [47]


def test_two_weeks_are_judged_against_earlier_stretches_as_long() -> None:
    rng = np.random.default_rng(7)
    values = rng.normal(100, 4, 170)
    values[-14:] += 20
    result = stats("anomaly", daily(values), value="sales", time="day", window=14)
    points = result.table("points")
    assert len(points) == 12
    assert np.flatnonzero(points["unusual"]).tolist() == [11]
    assert points["day"].iloc[-1] == pd.Timestamp("2026-06-06")


def test_a_return_rate_is_judged_against_its_category() -> None:
    rng = np.random.default_rng(7)
    rates = np.concatenate([rng.normal(0.05, 0.01, 30), rng.normal(0.3, 0.02, 30)])
    rates[3] = 0.3
    frame = pd.DataFrame(
        {
            "product": [f"P{i}" for i in range(60)],
            "category": ["Home"] * 30 + ["Shoes"] * 30,
            "rate": rates,
        }
    )
    result = stats("anomaly", frame, value="rate", by="category")
    points = result.table("points")
    # 30% is ordinary for shoes, and very unusual for home goods.
    assert points.loc[points["unusual"].astype(bool), "product"].tolist() == ["P3"]
    assert result.summary == "1 of 60 rate values is unusual."


def test_chance_rarely_looks_unusual_across_many_groups() -> None:
    rng = np.random.default_rng(7)
    rows = 200 * 40
    frame = pd.DataFrame(
        {"product": np.repeat(np.arange(200).astype(str), 40), "sales": rng.normal(50, 5, rows)}
    )
    points = stats("anomaly", frame, value="sales", by="product").table("points")
    assert int(points["unusual"].sum()) < rows * 0.002


def test_a_missing_value_is_never_read_as_zero() -> None:
    frame = daily([*np.arange(19.0), None])
    with pytest.raises(InputProblemError, match="rows with no value"):
        stats("anomaly", frame, value="sales", time="day")


def test_ordinary_noise_on_a_weekly_pattern_rarely_looks_unusual() -> None:
    rng = np.random.default_rng(7)
    week = np.tile([10.0, 12, 13, 15, 30, 60, 55], 20)
    found = 0
    for _ in range(20):
        frame = daily(week + rng.normal(0, 1, 140))
        points = stats("anomaly", frame, value="sales", time="day").table("points")
        found += int(points["unusual"].sum())
    assert found < 20 * 140 * 0.01


@pytest.mark.parametrize("name", ["trend", "anomaly"])
def test_a_row_with_no_day_is_not_read_as_the_latest(name: str) -> None:
    frame = daily(np.arange(20.0))
    frame.loc[3, "day"] = pd.NaT
    with pytest.raises(InputProblemError, match="day has rows with no value"):
        stats(name, frame, value="sales", time="day")


def test_a_season_has_to_be_at_least_one_period() -> None:
    with pytest.raises(InputProblemError, match="season_length has to be 1 or more"):
        stats("trend", daily(np.arange(20.0)), value="sales", time="day", season_length=-7)


def test_a_group_column_may_be_called_group() -> None:
    frame = pd.DataFrame({"group": ["Home"] * 10 + ["Shoes"] * 10, "rate": np.arange(20.0)})
    points = stats("anomaly", frame, value="rate", by="group").table("points")
    assert points["group"].value_counts().to_dict() == {"Home": 10, "Shoes": 10}


@pytest.mark.parametrize(
    ("value", "said"),
    [(1.2e-10, "1.2e-10"), (1e-20, "1e-20"), (0.05, "0.05"), (99.96, "100"), (1149.2, "1,149")],
)
def test_a_size_reads_as_a_person_would_say_it(value: float, said: str) -> None:
    assert about(-value) == said


def test_a_long_series_gives_the_same_slope_in_bounded_memory(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rng = np.random.default_rng(7)
    walk = rng.normal(0.1, 3, 600).cumsum()
    shapes = [walk, walk[:-1], np.round(walk), rng.integers(0, 3, 600) * 1.0, np.ones(600)]
    cases = [(np.asarray(each, np.float64), season) for each in shapes for season in (1, 7)]
    whole = [series.slope_of(values, season) for values, season in cases]
    monkeypatch.setattr(series, "SLOPES_HELD", 2_000)
    tracemalloc.start()
    found = [series.slope_of(values, season) for values, season in cases]
    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    assert found == whole
    # Every pair of 600 periods takes 1.4 MB.
    assert peak < 500_000
