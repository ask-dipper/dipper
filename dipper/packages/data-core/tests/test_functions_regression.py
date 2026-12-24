"""explain_factors and predict_outcome on data made from known effects."""

import numpy as np
import pandas as pd
import pytest
from dipper_data_core.functions.support import InputProblemError
from function_runs import at, num, stats
from scipy.stats import linregress

WEEKS = 160


def weeks() -> pd.DataFrame:
    """Sales are 100 + 3 x spend - 40 x discount + 25 on email weeks, with some noise."""
    rng = np.random.default_rng(7)
    spend, discount = rng.uniform(5, 25, WEEKS), rng.uniform(0, 1, WEEKS)
    email = rng.random(WEEKS) < 0.4
    noise = rng.normal(0, 5, WEEKS)
    return pd.DataFrame(
        {
            "week": pd.date_range("2023-01-02", periods=WEEKS, freq="7D"),
            "spend": spend,
            "discount": discount,
            "email": np.where(email, "sent", "none"),
            "sales": 100 + 3 * spend - 40 * discount + 25 * email + noise,
        }
    )


FACTORS = ["spend", "discount", "email"]


def test_each_factors_effect_with_the_others_held() -> None:
    result = stats("explain_factors", weeks(), outcome="sales", factors=FACTORS)
    factors = result.table("factors")
    assert num(factors, "effect", factor="spend") == pytest.approx(3, abs=0.3)
    assert num(factors, "effect", factor="discount") == pytest.approx(-40, abs=5)
    assert num(factors, "effect", factor="email = sent") == pytest.approx(25, abs=3)
    assert factors["clear"].all()
    assert result.number("explained") > 0.9
    assert "doesn't show that one causes" in result.warnings


def test_one_factor_is_a_correlation() -> None:
    frame = weeks()
    result = stats("explain_factors", frame, outcome="sales", factors=["spend"])
    reference = linregress(frame["spend"], frame["sales"])
    factors = result.table("factors")
    assert num(factors, "effect", factor="spend") == pytest.approx(float(reference.slope))
    assert num(factors, "strength", factor="spend") == pytest.approx(float(reference.rvalue))


def test_two_numbers_that_only_both_grow_have_no_link() -> None:
    rng = np.random.default_rng(7)
    at_week = np.arange(WEEKS)
    linked = 0
    for _ in range(100):
        frame = weeks().assign(
            visits=1000 + 9 * at_week + rng.normal(0, 20, WEEKS),
            sales=200 + 4 * at_week + rng.normal(0, 20, WEEKS),
        )
        asked = {"outcome": "sales", "factors": ["visits"], "time": "week"}
        linked += bool(stats("explain_factors", frame, **asked).table("factors")["clear"].any())
    assert linked <= 11


def test_an_effect_that_shows_two_weeks_later() -> None:
    rng = np.random.default_rng(7)
    frame = weeks()
    frame["sales"] = 50 + 4 * frame["spend"].shift(2).fillna(0) + rng.normal(0, 1, WEEKS)
    asked = {"outcome": "sales", "factors": ["spend"], "time": "week"}
    result = stats("explain_factors", frame, **asked, lags={"spend": 2})
    assert num(result.table("factors"), "effect", factor="spend") == pytest.approx(4, abs=0.1)
    assert result.number("observations") == WEEKS - 2


def test_factors_that_move_together_cannot_be_told_apart() -> None:
    rng = np.random.default_rng(7)
    frame = weeks()
    frame["clicks"] = frame["spend"] * 40 + rng.normal(0, 5, WEEKS)
    result = stats("explain_factors", frame, outcome="sales", factors=["spend", "clicks"])
    assert "can't be told apart" in result.warnings
    frame["cents"] = frame["spend"] * 100
    with pytest.raises(InputProblemError, match="never changes on its own"):
        stats("explain_factors", frame, outcome="sales", factors=["spend", "cents"])


def test_chance_seldom_makes_a_factor_clear() -> None:
    rng = np.random.default_rng(7)
    clear = 0
    for _ in range(200):
        frame = pd.DataFrame(rng.normal(size=(60, 4)), columns=["sales", "a", "b", "c"])
        found = stats("explain_factors", frame, outcome="sales", factors=["a", "b", "c"])
        clear += bool(found.table("factors")["clear"].any())
    assert clear <= 22


@pytest.mark.parametrize("budget", [0.1, 123_456_789.123])
@pytest.mark.parametrize("growth", [0, 0.1])
def test_an_outcome_the_calendar_says_exactly_has_no_factors(budget: float, growth: float) -> None:
    flat = weeks().assign(sales=budget * (1 + growth * np.arange(WEEKS)))
    with pytest.raises(InputProblemError, match="sales never changes on its own"):
        stats("explain_factors", flat, outcome="sales", factors=["spend"], time="week")


def test_too_few_rows_for_the_factors() -> None:
    with pytest.raises(InputProblemError, match="Use fewer factors"):
        stats("explain_factors", weeks().head(12), outcome="sales", factors=FACTORS)


def test_a_what_if_lands_in_its_range_and_says_how_far_off_it_is() -> None:
    scenario = {"spend": 20.0, "discount": 0.15, "email": "sent"}
    asked = {"outcome": "sales", "factors": FACTORS}
    result = stats("predict_outcome", weeks(), **asked, scenarios=[scenario])
    row = result.table("scenarios")
    assert num(row, "predicted", spend=20.0) == pytest.approx(179, abs=4)
    assert num(row, "low", spend=20.0) < 179 < num(row, "high", spend=20.0)
    assert result.number("usual_miss") == pytest.approx(4, abs=1.5)
    assert result.number("miss_when_guessing_the_average") > 2 * result.number("usual_miss")
    assert "goes past" not in result.warnings


def test_nine_in_ten_outcomes_land_in_the_range() -> None:
    rng = np.random.default_rng(7)
    inside = 0
    for _ in range(300):
        x = rng.uniform(0, 10, 41)
        y = 5 * x + rng.normal(0, 4, 41)
        frame = pd.DataFrame({"x": x[:40], "y": y[:40]})
        asked = {"outcome": "y", "factors": ["x"], "scenarios": [{"x": float(x[40])}]}
        row = stats("predict_outcome", frame, **asked).table("scenarios")
        inside += bool(row["low"].iloc[0] <= y[40] <= row["high"].iloc[0])
    assert 0.85 <= inside / 300 <= 0.95


def test_a_what_if_past_the_data_says_so() -> None:
    asked = {"outcome": "sales", "factors": ["spend"], "scenarios": [{"spend": 90}]}
    result = stats("predict_outcome", weeks(), **asked)
    assert "goes past what the data covers: spend" in result.warnings
    assert at(result.table("scenarios"), "beyond_the_data", spend=90) is True


def test_a_what_if_from_noise_says_not_to_rely_on_it() -> None:
    frame = pd.DataFrame(np.random.default_rng(1).normal(size=(60, 2)), columns=["sales", "moon"])
    asked = {"outcome": "sales", "factors": ["moon"], "scenarios": [{"moon": 0.1}]}
    assert "Don't rely on it" in stats("predict_outcome", frame, **asked).warnings


def test_a_what_if_needs_every_factor() -> None:
    asked = {"outcome": "sales", "factors": FACTORS, "scenarios": [{"spend": 3}]}
    with pytest.raises(InputProblemError, match="spend, discount, email"):
        stats("predict_outcome", weeks(), **asked)
