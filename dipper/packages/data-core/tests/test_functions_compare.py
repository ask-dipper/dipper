"""compare_rows on tables whose differences are known."""

from typing import cast

import pandas as pd
import pytest
from dipper_data_core.functions.library import function
from dipper_data_core.functions.support import InputProblemError
from dipper_data_core.sandbox.function_run import returned
from function_runs import Answer, at


def compare(first: pd.DataFrame, second: pd.DataFrame, **arguments: object) -> Answer:
    result = function("builtins.stats.compare_rows")(first, second, **arguments)
    assert isinstance(result, dict)
    return Answer(cast("dict[str, object]", result))


def keys(answer: Answer, table: str) -> list[object]:
    return answer.table(table)["key"].tolist()


def test_finds_what_is_missing_extra_and_different() -> None:
    store = pd.DataFrame({"sku": ["MUG", "TENT", "PEG"], "stock": [4, 7, 9], "price": [12, 90, 3]})
    depot = pd.DataFrame({"sku": ["TENT", "MUG", "ROPE"], "stock": [7, 5, 1], "price": [90, 12, 8]})
    answer = compare(store, depot, key=["sku"], columns=["stock", "price"])
    assert answer.table("differences").to_dict(orient="records") == [
        {"key": "MUG", "column": "stock", "first_value": "4", "second_value": "5"}
    ]
    assert (keys(answer, "only_in_first"), keys(answer, "only_in_second")) == (["PEG"], ["ROPE"])
    assert [answer.number(name) for name in ("in_both", "same", "different")] == [2, 1, 1]
    assert answer.summary == (
        "1 of 2 rows compared is different. Only in the first table: 1. Only in the second: 1."
    )


def test_pairs_columns_with_other_names_and_a_key_of_several() -> None:
    first = pd.DataFrame({"a.title": ["Tee", "Tee"], "a.size": ["S", "M"], "a.price": [20, 22]})
    second = pd.DataFrame({"name": ["Tee", "Tee"], "fit": ["M", "S"], "cost": [22, 21]})
    answer = compare(
        first,
        second,
        key=["a.title", "a.size"],
        columns=["a.price"],
        second_key=["name", "fit"],
        second_columns=["cost"],
    )
    assert at(answer.table("differences"), "second_value", key="Tee / S") == "21"
    assert len(answer.table("differences")) == 1


def test_numbers_match_however_each_side_kept_them() -> None:
    # A column with a gap comes back as decimals, and some tools send numbers as text.
    first = pd.DataFrame({"id": [1.0, 2.0, 3.0], "price": [10.0, 0.1 + 0.2, None]})
    second = pd.DataFrame({"id": ["1", "2", "3"], "price": ["10.00", "0.3", None]})
    assert compare(first, second, key=["id"], columns=["price"]).number("same") == 3


def test_long_ids_that_differ_in_the_last_digit_stay_apart() -> None:
    first = pd.DataFrame({"id": [9007199254740992, 9007199254740993]})
    second = pd.DataFrame({"id": ["9007199254740993", "9007199254740994"]})
    answer = compare(first, second, key=["id"], columns=[])
    assert keys(answer, "only_in_first") == ["9007199254740992"]
    assert keys(answer, "only_in_second") == ["9007199254740994"]


def test_codes_kept_as_text_are_not_read_as_numbers() -> None:
    first, second = (pd.DataFrame({"id": ["a"], "code": [code]}) for code in ("007", "7"))
    assert compare(first, second, key=["id"], columns=["code"]).number("different") == 1


def test_long_codes_kept_as_numbers_that_differ_a_little_are_different() -> None:
    # A barcode has 13 digits, and one product's is often a digit away from the next.
    first = pd.DataFrame({"id": ["a", "b"], "code": [7501234567890, 9007199254740992]})
    second = pd.DataFrame({"id": ["a", "b"], "code": ["7501234567891", "9007199254740993"]})
    answer = compare(first, second, key=["id"], columns=["code"])
    assert keys(answer, "differences") == ["a", "b"]
    assert compare(first, second, key=["id"], columns=["code"], tolerance=1).number("same") == 2


def test_a_missing_value_is_a_difference_and_a_tolerance_allows_small_ones() -> None:
    first = pd.DataFrame({"id": ["a", "b", "c"], "n": [1.0, None, 5.0]})
    second = pd.DataFrame({"id": ["a", "b", "c"], "n": [1.01, 2.0, 5.5]})
    answer = compare(first, second, key=["id"], columns=["n"], tolerance=0.02)
    assert keys(answer, "differences") == ["b", "c"]
    assert at(answer.table("differences"), "first_value", key="b") is None


def test_times_match_whatever_the_rest_of_their_column_holds() -> None:
    first = pd.DataFrame({"id": [1], "at": pd.to_datetime(["2026-11-02"])})
    second = pd.DataFrame(
        {"id": [1, 2], "at": pd.to_datetime(["2026-11-02T00:00:00", "2026-11-02T09:30:00"])}
    )
    assert compare(first, second, key=["id"], columns=["at"]).number("same") == 1


def test_never_pairs_a_key_that_repeats_or_is_missing() -> None:
    first = pd.DataFrame({"sku": ["MUG", "MUG", "TENT", None], "n": [1, 2, 3, 4]})
    second = pd.DataFrame({"sku": ["MUG", "TENT"], "n": [1, 3]})
    answer = compare(first, second, key=["sku"], columns=["n"])
    assert answer.number("in_both") == 1
    assert answer.table("repeated").to_dict(orient="records") == [
        {"table": "first", "key": "MUG", "rows": 2}
    ]
    assert keys(answer, "only_in_second") == []
    assert "no key in the first table, left out: 1." in answer.warnings
    assert "not compared: 1." in answer.warnings


def test_says_when_nothing_pairs() -> None:
    first, second = pd.DataFrame({"id": ["a"]}), pd.DataFrame({"id": ["b"]})
    answer = compare(first, second, key=["id"], columns=[])
    assert answer.summary.startswith("No row could be paired.")


def test_an_empty_table_leaves_every_row_on_the_other_side() -> None:
    empty = pd.DataFrame({"id": [], "n": []})
    answer = compare(pd.DataFrame({"id": [1], "n": [2]}), empty, key=["id"], columns=["n"])
    assert keys(answer, "only_in_first") == ["1"]
    sent = returned(answer.parts, {"differences": ["key", "column"]})
    assert sent.tables["differences"].rows == []


@pytest.mark.parametrize(
    ("arguments", "message"),
    [
        ({"key": [], "columns": []}, "at least one column"),
        ({"key": ["id"], "columns": ["n"], "tolerance": -1}, "below zero"),
        ({"key": ["id"], "columns": ["n"], "second_columns": []}, "second_columns needs one"),
        ({"key": ["sku"], "columns": []}, "no column sku"),
    ],
)
def test_says_what_was_asked_wrong(arguments: dict[str, object], message: str) -> None:
    rows = pd.DataFrame({"id": [1], "n": [2]})
    with pytest.raises(InputProblemError, match=message):
        compare(rows, rows, **arguments)
