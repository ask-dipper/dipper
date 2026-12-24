"""Which runs the ``raw_upgrade`` sensor asks for, without Dagster (ADR 0074)."""

from __future__ import annotations

import dagster as dg
from analytics_client_config.run_tags import FINGERPRINT_TAG

from analytics_ingestion.declared_columns import DECLARED
from analytics_ingestion.defs import raw_upgrade as module

SUCCESS = dg.DagsterRunStatus.SUCCESS
FAILURE = dg.DagsterRunStatus.FAILURE
QUEUED = dg.DagsterRunStatus.QUEUED
FPS = {"shopify_orders": "aaa", "klaviyo": "bbb"}


def _requested(decision: module.Decision) -> dict[str, str | None]:
    return {
        request.tags[FINGERPRINT_TAG].split(":")[0]: request.run_key
        for request in decision.requests
    }


def test_an_empty_cursor_asks_for_every_source_with_a_step() -> None:
    decision = module.decide(FPS, {}, {})

    assert _requested(decision) == {
        "shopify_orders": "shopify_orders:aaa:1",
        "klaviyo": "klaviyo:bbb:1",
    }
    assert decision.cursor == {}


def test_nothing_changed_asks_for_nothing() -> None:
    decision = module.decide(FPS, dict(FPS), {})

    assert decision.requests == []
    assert decision.cursor == FPS


def test_a_successful_run_records_its_fingerprint() -> None:
    runs = {"shopify_orders:aaa": [SUCCESS], "klaviyo:bbb": [SUCCESS]}

    decision = module.decide(FPS, {}, runs)

    assert decision.requests == []
    assert decision.cursor == FPS


def test_a_failed_run_is_retried_up_to_three_times() -> None:
    once = module.decide(FPS, {"klaviyo": "bbb"}, {"shopify_orders:aaa": [FAILURE]})
    assert _requested(once) == {"shopify_orders": "shopify_orders:aaa:2"}

    thrice = {"shopify_orders:aaa": [FAILURE, FAILURE, FAILURE]}
    spent = module.decide(FPS, {"klaviyo": "bbb"}, thrice)
    assert (spent.requests, spent.exhausted) == ([], ["shopify_orders"])


def test_a_waiting_run_is_left_to_finish() -> None:
    decision = module.decide(FPS, {"klaviyo": "bbb"}, {"shopify_orders:aaa": [QUEUED]})

    assert decision.requests == []
    assert decision.cursor == {"klaviyo": "bbb"}


def test_one_changed_source_asks_for_one_run() -> None:
    decision = module.decide(FPS, {"shopify_orders": "old", "klaviyo": "bbb"}, {})

    assert _requested(decision) == {"shopify_orders": "shopify_orders:aaa:1"}
    assert decision.cursor == {"shopify_orders": "old", "klaviyo": "bbb"}


def test_a_source_turned_off_leaves_the_cursor() -> None:
    decision = module.decide({"klaviyo": "bbb"}, dict(FPS), {})

    assert decision.requests == []
    assert decision.cursor == {"klaviyo": "bbb"}


def test_a_fingerprint_changes_with_a_declared_column() -> None:
    before = module.columns_fingerprint(DECLARED["shopify_orders"])
    tables = dict(DECLARED["shopify_orders"])
    tables["orders"] = {
        name: hint
        for name, hint in tables["orders"].items()
        if name != "retail_location_id"
    }

    assert module.columns_fingerprint(tables) != before
    assert module.columns_fingerprint(dict(DECLARED["shopify_orders"])) == before
