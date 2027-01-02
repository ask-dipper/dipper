"""test_difference, cluster, explain_difference, explain_change and affinity on known answers."""

import numpy as np
import pandas as pd
import pytest
from dipper_data_core.functions.support import InputProblemError
from function_runs import at, num, stats
from scipy.stats import ttest_ind


def test_a_real_gap_and_a_chance_one() -> None:
    rng = np.random.default_rng(7)
    frame = pd.DataFrame(
        {
            "channel": np.repeat(["web", "pos", "app"], 200),
            "aov": np.concatenate([rng.normal(100, 10, 400), rng.normal(110, 10, 200)]),
        }
    )
    result = stats("test_difference", frame, value="aov", group="channel")
    found = result.table("differences")
    assert at(found, "result", group="app") == "Clear difference"
    assert at(found, "result", group="pos") == "Could be chance"
    web, app = (frame.loc[frame["channel"].eq(name), "aov"] for name in ("web", "app"))
    reference = ttest_ind(app, web, equal_var=False).confidence_interval(0.95)
    assert num(found, "low", group="app") == pytest.approx(float(reference.low))


def test_a_difference_is_tested_for_each_product() -> None:
    rng = np.random.default_rng(7)
    frame = pd.DataFrame(
        {
            "product": np.tile(np.repeat(["Tent", "Mug"], 30), 2),
            "compareDateRange": np.repeat(["last month", "this month"], 60),
            "sales": np.concatenate(
                [
                    rng.normal(50, 3, 30),
                    rng.normal(20, 3, 30),
                    rng.normal(60, 3, 30),
                    rng.normal(20, 3, 30),
                ]
            ),
        }
    )
    asked = {"value": "sales", "group": "compareDateRange", "by": "product"}
    found = stats("test_difference", frame, **asked).table("differences")
    assert at(found, "result", of="Tent") == "Clear difference"
    assert at(found, "result", of="Mug") == "Could be chance"
    assert at(found, "baseline", of="Mug") == "last month"


def test_two_rows_are_not_enough_to_test() -> None:
    frame = pd.DataFrame({"period": ["a", "b"], "sales": [100.0, 200.0]})
    result = stats("test_difference", frame, value="sales", group="period")
    assert result.summary == "There isn't enough data to compare."


def customers() -> pd.DataFrame:
    """Three plain groups: in-store buyers of little, and two kinds of web buyer."""
    rng = np.random.default_rng(7)
    size = 120
    return pd.DataFrame(
        {
            "kind": np.repeat(["store", "regular", "whale"], size),
            "channel": np.repeat(["pos", "web", "web"], size),
            "orders": np.concatenate([rng.normal(m, 0.4, size) for m in (1, 5, 20)]).clip(0),
            "spend": np.concatenate([rng.normal(m, m / 15, size) for m in (40, 400, 6000)]),
        }
    )


def test_the_elbow_finds_the_groups_and_shows_the_curve() -> None:
    frame = customers()
    asked = {"columns": ["orders", "spend", "channel"], "encodings": {"spend": "log"}}
    result = stats("cluster", frame, **asked)
    rows = result.table("rows")
    assert rows.groupby("kind")["cluster"].nunique().tolist() == [1, 1, 1]
    assert rows["cluster"].nunique() == 3
    elbow = result.table("elbow")
    assert elbow["clusters"].tolist() == list(range(1, 11))
    assert at(elbow, "chosen", clusters=3) is True
    assert elbow["spread_left"].is_monotonic_decreasing
    clusters = result.table("clusters")
    assert clusters["size"].tolist() == [120, 120, 120]
    assert set(clusters["channel"]) == {"pos", "web"}


def test_the_caller_picks_another_number_of_groups() -> None:
    result = stats("cluster", customers(), columns=["orders"], k=5)
    assert len(result.table("clusters")) == 5
    assert at(result.table("elbow"), "chosen", clusters=5) is True


def test_ordered_text_needs_its_order() -> None:
    frame = pd.DataFrame({"size": ["S", "M", "L", "XL"] * 10})
    asked = {"columns": ["size"], "encodings": {"size": "ordinal"}}
    with pytest.raises(InputProblemError, match="Give the order of size"):
        stats("cluster", frame, **asked)
    result = stats("cluster", frame, **asked, orders={"size": ["S", "M", "L", "XL"]}, k=2)
    rows = result.table("rows").drop_duplicates().set_index("size")["cluster"]
    assert rows["S"] == rows["M"] != rows["L"] == rows["XL"]


def test_a_row_with_a_missing_value_has_no_cluster() -> None:
    frame = customers()
    frame.loc[0, "orders"] = np.nan
    result = stats("cluster", frame, columns=["orders"])
    assert pd.isna(result.table("rows")["cluster"].iloc[0])
    assert "1 rows have a missing value" in result.warnings


def test_rows_that_are_all_alike_have_no_clusters() -> None:
    with pytest.raises(InputProblemError, match="too few"):
        stats("cluster", pd.DataFrame({"orders": [4.0] * 50}), columns=["orders"])


def test_clusters_go_straight_into_explain_difference() -> None:
    clustered = stats("cluster", customers(), columns=["orders", "spend"], k=3)
    rows = clustered.table("rows")
    result = stats("explain_difference", rows, group="cluster", traits=["spend", "channel"])
    traits = result.table("traits")
    assert set(traits["group"]) == {"Cluster 1", "Cluster 2", "Cluster 3"}
    store = str(rows.loc[rows["kind"].eq("store"), "cluster"].iloc[0])
    assert num(traits, "effect", group=store, trait="channel = pos") == pytest.approx(1)
    assert num(traits, "effect", group=store, trait="spend") == pytest.approx(-1)
    assert f"{store}: most different by" in result.summary


def test_a_trait_that_says_nothing_is_not_clear() -> None:
    rng = np.random.default_rng(7)
    frame = pd.DataFrame(
        {
            "returned": rng.random(600) < 0.3,
            "weight": rng.normal(5, 1, 600),
            "gift": rng.random(600) < 0.5,
        }
    )
    result = stats(
        "explain_difference", frame, group="returned", traits=["weight", "gift"], only="True"
    )
    assert result.summary == "No trait clearly sets a group apart."


def orders() -> pd.DataFrame:
    """AOV went from $160 to $148: more orders for cheap mugs, and tents got a little cheaper."""
    return pd.DataFrame(
        {
            "type": ["Tent", "Mug"] * 2,
            "period": ["before", "before", "after", "after"],
            "revenue": [15_000.0, 1_000.0, 13_800.0, 1_000.0],
            "orders": [60, 40, 56, 44],
        }
    )


def test_mix_and_rate_add_up_to_the_change_exactly() -> None:
    asked = {"value": "revenue", "weight": "orders", "part": "type", "period": "period"}
    result = stats("explain_change", orders(), **asked)
    assert (result.number("before"), result.number("after")) == (160, 148)
    assert result.number("mix") + result.number("rate") == pytest.approx(-12)
    parts = result.table("parts")
    assert parts["change"].sum() == pytest.approx(-12)
    assert num(parts, "rate", part="Tent") == pytest.approx(0.56 * (13_800 / 56 - 250))
    assert num(parts, "mix", part="Mug") == pytest.approx(0.04 * (25 - 160))
    assert result.summary.startswith("Revenue per orders fell by 12, 160 to 148.")


def test_a_total_splits_into_volume_mix_and_rate() -> None:
    frame = orders()
    frame.loc[len(frame)] = ["Lamp", "after", 900.0, 10]
    asked = {"value": "revenue", "weight": "orders", "part": "type", "period": "period"}
    result = stats("explain_change", frame, **asked, explain="total")
    effects = [result.number(name) for name in ("volume", "mix", "rate")]
    assert sum(effects) == pytest.approx(result.number("change"))
    assert result.number("change") == -300
    parts = result.table("parts")
    assert parts["change"].sum() == pytest.approx(-300)
    # A new product has no earlier average, so none of its effect is a change of rate.
    assert num(parts, "rate", part="Lamp") == 0


def test_a_total_splits_by_part() -> None:
    asked = {"value": "revenue", "part": "type", "period": "period", "before": "after"}
    result = stats("explain_change", orders(), **asked)
    assert result.table("parts")["change"].tolist() == [1200, 0]


def test_a_change_needs_two_periods() -> None:
    frame = orders().query("period == 'before'")
    with pytest.raises(InputProblemError, match="exactly two periods"):
        stats("explain_change", frame, value="revenue", part="type", period="period")


def test_products_bought_together_stand_out_from_chance() -> None:
    rng = np.random.default_rng(7)
    rows: list[tuple[int, str]] = []
    for order in range(2000):
        if order % 10 == 0:
            rows += [(order, "Tent"), (order, "Pegs")]
        rows += [(order, item) for item in ("Mug", "Socks") if rng.random() < 0.5]
    frame = pd.DataFrame(rows, columns=["order", "product"])
    result = stats("affinity", frame, basket="order", item="product")
    pairs = result.table("pairs")
    assert pairs[["item", "with_item"]].to_numpy().tolist() == [["Tent", "Pegs"]]
    assert num(pairs, "together", item="Tent") == 200
    assert num(pairs, "share_of_item", item="Tent") == 1
    assert num(pairs, "lift", item="Tent") > 5
    assert "Tent and Pegs" in result.summary


def test_a_missing_column_names_the_ones_there_are() -> None:
    with pytest.raises(InputProblemError, match=r"no column basket\. The table has order"):
        stats("affinity", pd.DataFrame({"order": [1]}), basket="basket", item="order")


def test_tables_stacked_with_their_old_row_numbers_still_compare() -> None:
    rng = np.random.default_rng(7)
    last, this = (
        pd.DataFrame({"month": name, "sales": rng.normal(mean, 1, 20)})
        for name, mean in (("May", 10), ("June", 14))
    )
    last.loc[0, "sales"] = None
    stacked = pd.concat([last, this])
    known = stacked[stacked["sales"].notna()]
    result = stats("test_difference", known, value="sales", group="month")
    assert num(result.table("differences"), "difference", group="June") == pytest.approx(4, abs=1)
    rows = stats("cluster", stacked, columns=["sales"], k=2).table("rows")
    assert rows["cluster"].isna().tolist() == [True] + [False] * 39


def test_a_total_that_did_not_change_says_only_that() -> None:
    asked = {"value": "sales", "part": "product", "period": "month"}
    frame = pd.DataFrame(
        {
            "product": ["A", "B", "C"] * 2,
            "month": ["May"] * 3 + ["June"] * 3,
            "sales": [0.1, 0.2, 0.3, 0.3, 0.2, 0.1],
        }
    )
    moved = stats("explain_change", frame, **asked)
    assert moved.summary.startswith("Sales didn't change. ")
    same = stats("explain_change", frame.assign(sales=1), **asked)
    assert same.summary == "Sales didn't change."
