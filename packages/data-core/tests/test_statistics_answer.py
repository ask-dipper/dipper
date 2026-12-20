"""What a stats command's code run returns: the shared contract, and invalid input without rows."""

import json
import multiprocessing
import sys
from concurrent.futures import ProcessPoolExecutor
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


def _imports_without_clustering_or_seasons() -> set[str]:
    request = Request(method="trend", rows=[{"value": n * 3} for n in range(12)], value="value")
    assert Result.model_validate_json(answer(request.model_dump_json())).strength.value == 3
    request.method = "anomaly"
    assert Result.model_validate_json(answer(request.model_dump_json())).strength.value == 0
    request = Request(
        method="drivers",
        rows=[{"segment": n < 30, "trait": n} for n in range(60)],
        group="segment",
        group_value=True,
        traits=["trait"],
    )
    assert Result.model_validate_json(answer(request.model_dump_json())).strength.value == -1
    return {"sklearn", "statsmodels"}.intersection(sys.modules)


def _imports_without_exact_tests() -> set[str]:
    weekly = Request(
        method="anomaly",
        rows=[{"value": n * 3} for n in range(52)],
        value="value",
        candidate_seasons=[52],
    )
    assert Result.model_validate_json(answer(weekly.model_dump_json())).strength.value == 0
    weekly.method = "trend"
    weekly.seasons = [4]
    assert Result.model_validate_json(answer(weekly.model_dump_json())).strength.value == 3
    drivers = Request(
        method="drivers",
        rows=[{"segment": n < 30, "trait": str(n % 3)} for n in range(60)],
        group="segment",
        group_value=True,
        traits=["trait"],
    )
    assert Result.model_validate_json(answer(drivers.model_dump_json())).strength.value == 0
    numeric = Request(
        method="drivers",
        rows=[{"segment": n < 30, "orders": n} for n in range(60)],
        group="segment",
        group_value=True,
        traits=["orders"],
    )
    assert Result.model_validate_json(answer(numeric.model_dump_json())).strength.value == -1
    comparison = Request(
        method="compare",
        rows=[{"orders": n} for n in range(30)],
        baseline=[{"orders": n - 1} for n in range(30)],
        value="orders",
    )
    assert Result.model_validate_json(answer(comparison.model_dump_json())).strength.value == 1
    series = Request(
        method="trend",
        rows=[{"x": n % 5, "y": n % 3} for n in range(50)],
        value="x",
        candidate_seasons=[7],
    )
    assert Result.model_validate_json(answer(series.model_dump_json())).strength.value == 0
    series.method = "correlate"
    series.other = "y"
    assert Result.model_validate_json(answer(series.model_dump_json())).strength.value is not None
    return {"scipy.signal", "scipy.stats"}.intersection(sys.modules)


def test_only_load_the_libraries_each_method_uses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Other tests may already have loaded both libraries. Each sandbox starts a fresh process.
    # Make pytest's fully qualified test module importable in the spawned interpreter.
    monkeypatch.setattr(sys, "path", [str(Path(__file__).parents[3]), *sys.path])
    fresh = multiprocessing.get_context("spawn")
    with ProcessPoolExecutor(max_workers=1, mp_context=fresh) as pool:
        assert pool.submit(_imports_without_exact_tests).result() == set()
        assert pool.submit(_imports_without_clustering_or_seasons).result() == set()


@pytest.mark.parametrize(
    "body",
    [
        '{"method":"trend","rows":[],"path":"/private"}',
        '{"method":"trend","rows":[{"value":"secret-row"}],"value":"value","seasons":[1]}',
    ],
)
def test_invalid_input_repeats_no_rows(body: str) -> None:
    assert answer(body) == INVALID
