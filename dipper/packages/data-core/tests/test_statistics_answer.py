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


def _strength(**request: object) -> float | None:
    body = Request.model_validate(request).model_dump_json()
    return Result.model_validate_json(answer(body)).strength.value


def _unneeded_imports() -> tuple[set[str], set[str]]:
    """What the methods load without needing it: before the exact trend test, then after it."""
    weeks = [{"value": n * 3} for n in range(52)]
    assert _strength(method="anomaly", rows=weeks, value="value", candidate_seasons=[52]) == 0
    assert _strength(method="trend", rows=weeks, value="value", seasons=[4]) == 3
    halves = {"method": "drivers", "group": "segment", "group_value": True, "traits": ["trait"]}
    text = [{"segment": n < 30, "trait": str(n % 3)} for n in range(60)]
    assert _strength(**halves, rows=text) == 0
    numeric = [{"segment": n < 30, "trait": n} for n in range(60)]
    assert _strength(**halves, rows=numeric) == -1
    now = [{"orders": n} for n in range(30)]
    before = [{"orders": n - 1} for n in range(30)]
    assert _strength(method="compare", rows=now, baseline=before, value="orders") == 1
    tied = [{"x": n % 5, "y": n % 3} for n in range(50)]
    assert _strength(method="trend", rows=tied, value="x", candidate_seasons=[7]) == 0
    linked = _strength(method="correlate", rows=tied, value="x", other="y", candidate_seasons=[7])
    assert linked is not None
    heavy = {"sklearn", "statsmodels", "scipy.signal", "scipy.stats"}
    loaded = heavy.intersection(sys.modules)
    # A short series without ties gets the exact test, which may load scipy.stats. Keep it last.
    assert _strength(method="trend", rows=weeks[:12], value="value") == 3
    return loaded, {"sklearn", "statsmodels"}.intersection(sys.modules)


def test_only_load_the_libraries_each_method_uses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Other tests may already have loaded both libraries. Each sandbox starts a fresh process.
    # Make pytest's fully qualified test module importable in the spawned interpreter.
    monkeypatch.setattr(sys, "path", [str(Path(__file__).parents[3]), *sys.path])
    fresh = multiprocessing.get_context("spawn")
    with ProcessPoolExecutor(max_workers=1, mp_context=fresh) as pool:
        assert pool.submit(_unneeded_imports).result() == (set(), set())


@pytest.mark.parametrize(
    "body",
    [
        '{"method":"trend","rows":[],"path":"/private"}',
        '{"method":"trend","rows":[{"value":"secret-row"}],"value":"value","seasons":[1]}',
    ],
)
def test_invalid_input_repeats_no_rows(body: str) -> None:
    assert answer(body) == INVALID
