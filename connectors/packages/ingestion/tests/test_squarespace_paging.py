"""Squarespace's pages are followed to the end, and no product is missed."""

import json
from pathlib import Path
from typing import cast, override

import pytest
import requests
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.squarespace.source import SQUARESPACE
from tests.conftest import ThrottledAdapter
from tests.source_environment import write_settings
from tests.squarespace_fakes import (
    END,
    HOST,
    START,
    FakeSquarespace,
    Record,
)


def product(key: str, modified: str = "2026-11-17T20:32:48.132Z") -> Record:
    return {
        "id": key,
        "modifiedOn": modified,
        "variants": [{"id": f"{key}-1"}, {"id": f"{key}-2"}],
    }


def order(key: str, state: str, modified: str = "2026-11-18T10:00:00.000Z") -> Record:
    return {
        "id": key,
        "createdOn": modified,
        "modifiedOn": modified,
        "paymentState": state,
        "lineItems": [{"id": f"{key}-line"}],
    }


def test_more_orders_at_one_second_than_a_page_holds_fail_the_load(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    tied = [order(f"u{number}", "PARTIALLY_PAID") for number in range(3)]
    _ = FakeSquarespace(result=list(tied)).install(throttled_adapter)

    with pytest.raises(PipelineStepFailed, match="more orders than one page"):
        _ = load(SQUARESPACE, write_settings(tmp_path), (START, END), ["orders"])


def test_products_still_missing_after_every_round_fail_the_load(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    class Stuck(FakeSquarespace):
        """Gives the first page again as the second, whatever is asked."""

        @override
        def answer(self, request: requests.PreparedRequest) -> str:
            page = cast(Record, json.loads(super().answer(request)))
            return json.dumps({**page, "products": self.lists["products"][:2]})

    api = Stuck(products=[product(f"tied{number}") for number in range(4)])
    _ = api.install(throttled_adapter)

    with pytest.raises(PipelineStepFailed, match="listed 4 products but gave only 2"):
        _ = load(SQUARESPACE, write_settings(tmp_path), (START, END), ["products"])


@pytest.mark.parametrize("pagination", [None, {}, {"hasNextPage": True}])
def test_a_page_that_does_not_say_how_to_go_on_fails_instead_of_ending_the_list(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, pagination: object
) -> None:
    def answer(_request: requests.PreparedRequest) -> str:
        return json.dumps({"contacts": [{"id": "c1"}], "pagination": pagination})

    _ = throttled_adapter(HOST, answer)

    with pytest.raises(PipelineStepFailed, match="how to read the next page"):
        _ = load(SQUARESPACE, write_settings(tmp_path), (START, END), ["contacts"])
