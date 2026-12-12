"""Fixed, deterministic methods the stats.* commands run in a code run's sandbox."""

from importlib import import_module
from typing import TYPE_CHECKING

from pydantic import ValidationError

from dipper_data_core.statistics.schema import Request, Result
from dipper_data_core.statistics.seasons import with_seasons

if TYPE_CHECKING:
    from collections.abc import Callable

    from dipper_data_core.statistics.schema import MethodName

# Each process answers one request. Importing every method up front also loads
# scikit-learn and statsmodels for ordinary trends, comparisons and correlations.
_MODULES: dict[MethodName, str] = {
    "correlate": "series",
    "trend": "series",
    "anomaly": "anomaly",
    "compare": "compare",
    "cluster": "customers",
    "drivers": "customers",
}


MIN_SEASON, MAX_SEASON = 2, 366
ROW_LIMIT = 10_000


def analyze(request: Request) -> Result:
    """Run a fixed method on validated rows, with no external I/O."""
    if any(
        period < MIN_SEASON or period > MAX_SEASON
        for period in [*request.seasons, *request.candidate_seasons]
    ):
        msg = "Season lengths must be between 2 and 366 periods."
        raise ValueError(msg)
    if request.method not in {"cluster", "drivers"} and len(request.rows) > ROW_LIMIT:
        msg = "Time series and grouped rows are limited to 10,000 observations."
        raise ValueError(msg)
    module = import_module(f"dipper_data_core.statistics.{_MODULES[request.method]}")
    method: Callable[[Request], Result] = getattr(module, request.method)
    return method(with_seasons(request))


INVALID = '{"error":"Invalid statistics input; check types, missing values, and settings."}'


def answer(body: str) -> str:
    """Parse a stats command's request, run it, and return the result as JSON.

    Invalid input gets one message that repeats none of the rows, so no source data reaches the
    error Dipper hands back (packages/core/src/stats/client.ts).
    """
    try:
        return analyze(Request.model_validate_json(body)).model_dump_json()
    except ValidationError, ValueError:
        return INVALID
