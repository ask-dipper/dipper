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
    PRODUCTS,
    START,
    FakeSquarespace,
    Record,
    rows,
)


def product(key: str, modified: str = "2026-11-17T20:32:48.132Z") -> Record:
    return {
        "id": key,
        "modifiedOn": modified,
        "variants": [{"id": f"{key}-1"}, {"id": f"{key}-2"}],
    }


@pytest.mark.parametrize(
    "turns",
    [
        # Only the whole list's second page is turned; the instant alone is not.
        [0, 3, 0],
        # The instant alone skips one too, and the whole list again finds it.
        [0, 3, 0, 3, 3, 0],
    ],
)
def test_products_changed_at_one_instant_all_load_once_when_pages_skip_some(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, turns: list[int]
) -> None:
    products = [
        product("newest", "2026-11-18T06:13:54.070Z"),
        *(product(f"tied{number}") for number in range(5)),
        product("oldest", "2026-08-25T17:22:26.244Z"),
    ]
    api = FakeSquarespace(products=products)
    api.page, api.turns = 3, turns
    _ = api.install(throttled_adapter)

    report = load(SQUARESPACE, write_settings(tmp_path), (START, END), ["products"])

    assert report["products_rows"] == 7
    assert rows(tmp_path, "select id from raw_squarespace.products order by id") == [
        ("newest",),
        ("oldest",),
        *((f"tied{number}",) for number in range(5)),
    ]
    assert rows(
        tmp_path,
        "select count(*), count(distinct id) from raw_squarespace.products__variants",
    ) == [(14, 14)]
    assert (
        PRODUCTS,
        {
            "modifiedAfter": "2026-11-17T20:32:48.131Z",
            "modifiedBefore": "2026-11-17T20:32:48.133Z",
        },
    ) in api.asked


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
