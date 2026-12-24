"""Check that every candidate grouping scores the same, bounded customer sample."""

from unittest.mock import patch

import numpy as np
import pytest
from dipper_data_core.statistics import analyze, customers
from dipper_data_core.statistics.common import SEED
from dipper_data_core.statistics.schema import Request
from sklearn.cluster import KMeans
from sklearn.metrics import silhouette_score


def test_reuse_one_distance_matrix_and_match_seeded_silhouettes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sample = 113
    monkeypatch.setattr(customers, "SILHOUETTE_SAMPLE", sample)
    orders = np.arange(180, dtype=np.float64) % 23
    web = np.arange(len(orders)) % 3 == 0
    request = Request(
        method="cluster",
        rows=[
            {"orders": float(value), "channel": "web" if web[i] else "pos"}
            for i, value in enumerate(orders)
        ],
        traits=["orders", "channel"],
    )
    with patch.object(customers, "silhouette_score", wraps=silhouette_score) as score:
        result = analyze(request)
    assert score.call_count == 7
    distances = score.call_args_list[0].args[0]
    assert distances.shape == (sample, sample)
    assert all(call.args[0] is distances for call in score.call_args_list)

    matrix = np.column_stack((orders, ~web, web))
    standardized = (matrix - matrix.mean(axis=0)) / matrix.std(axis=0)
    reference: dict[int, float] = {}
    for k in range(2, 9):
        labels = KMeans(n_clusters=k, random_state=SEED, n_init=10).fit_predict(standardized)
        reference[k] = silhouette_score(standardized, labels, sample_size=sample, random_state=SEED)
    assert result.method.settings["groups"] == max(reference, key=reference.__getitem__)
    assert result.strength.value == max(reference.values())


def test_look_beyond_identical_first_customers_before_limiting_the_group_count(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(customers, "SILHOUETTE_SAMPLE", 100)
    request = Request(
        method="cluster", rows=[{"orders": i // 200} for i in range(600)], traits=["orders"]
    )
    result = analyze(request)
    assert result.method.settings["groups"] == 3
    assert result.strength.value == pytest.approx(1)
    assert [row["customers"] for row in result.table.rows] == [200, 200, 200]


def test_no_distances_for_customers_with_identical_traits() -> None:
    request = Request(
        method="cluster",
        rows=[{"orders": 4, "channel": "online"} for _ in range(120)],
        traits=["orders", "channel"],
    )
    with patch.object(customers, "pairwise_distances") as distances:
        result = analyze(request)
    distances.assert_not_called()
    assert result.verdict == "These traits don't split customers into separate groups."
    assert result.strength.value is None
    assert not result.table.rows


def test_skip_a_group_count_whose_sample_holds_one_group() -> None:
    # Two groups put the three largest buyers alone, and the scored sample misses all three.
    spend = np.random.default_rng(1).gamma(2, 50, 20_000)
    spend[:3] = 500_000
    request = Request(
        method="cluster", rows=[{"spend": float(value)} for value in spend], traits=["spend"]
    )
    result = analyze(request)
    assert result.strength.value is not None
    assert result.verdict.startswith("Customers fall into ")
    counts = [row["customers"] for row in result.table.rows]
    assert len(counts) > 2
    assert 3 in counts


def test_a_constant_trait_describes_no_group() -> None:
    # 49.9 has no exact form, so its standard deviation over many customers isn't quite zero.
    request = Request(
        method="cluster",
        rows=[{"order_value": 49.9, "orders": i % 2 * 50 + i % 5} for i in range(200)],
        traits=["order_value", "orders"],
    )
    descriptions = [str(row["description"]) for row in analyze(request).table.rows]
    assert len(descriptions) == 2
    assert all("orders" in text and "order value" not in text for text in descriptions)
