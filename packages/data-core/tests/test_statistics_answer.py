"""What a stats command's code run returns: the shared contract, and invalid input without rows."""

import json
from pathlib import Path
from typing import TypedDict

import pytest
from dipper_data_core.statistics import INVALID, answer
from dipper_data_core.statistics.schema import Request, Result
from pydantic import JsonValue, TypeAdapter


class ContractCase(TypedDict):
    """One round trip shared with the TypeScript runner tests."""

    request: dict[str, JsonValue]
    response: dict[str, JsonValue]


_FIXTURE = Path(__file__).parent / "fixtures" / "statistics-contract.json"
_CONTRACT = TypeAdapter(dict[str, ContractCase]).validate_json(_FIXTURE.read_bytes(), strict=True)


@pytest.mark.parametrize("case", _CONTRACT.values(), ids=_CONTRACT)
def test_shared_statistics_contract(case: ContractCase) -> None:
    response: object = json.loads(answer(json.dumps(case["request"])))
    assert response == case["response"]


def test_round_trip() -> None:
    request = Request(method="trend", rows=[{"value": n * 3} for n in range(12)], value="value")
    assert Result.model_validate_json(answer(request.model_dump_json())).strength.value == 3


@pytest.mark.parametrize(
    "body",
    [
        '{"method":"trend","rows":[],"path":"/private"}',
        '{"method":"trend","rows":[{"value":"secret-row"}],"value":"value","seasons":[1]}',
    ],
)
def test_invalid_input_repeats_no_rows(body: str) -> None:
    assert answer(body) == INVALID
