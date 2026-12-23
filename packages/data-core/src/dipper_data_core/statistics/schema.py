"""The strict contract between a stats command and its run: no queries, keys, or paths."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Cell = str | float | int | bool | None
Row = dict[str, Cell]
MethodName = Literal["correlate", "trend", "anomaly", "compare", "cluster", "drivers"]
# A season's length in periods.
Season = Annotated[int, Field(ge=2, le=366)]


class WireModel(BaseModel):
    """Reject unknown fields and non-finite numbers at the boundary."""

    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Request(WireModel):
    """Only data fetched by the command, and fixed method settings."""

    method: MethodName
    rows: list[Row] = Field(max_length=200_000)
    baseline: list[Row] = Field(default_factory=list[Row], max_length=10_000)
    value: str = ""
    other: str = ""
    # What a person calls the value, the other value, and one period ("week"), for the verdict.
    value_title: str = ""
    other_title: str = ""
    unit: str = ""
    traits: list[str] = Field(default_factory=list, max_length=20)
    group: str = ""
    group_value: Cell = None
    lag: int = Field(default=0, ge=-365, le=365)
    candidate_seasons: list[Season] = Field(default_factory=list[Season], max_length=2)
    seasons: list[Season] = Field(default_factory=list[Season], max_length=2)


class Evidence(WireModel):
    """A number with what it measures, or the test's p-value with how sure it is in plain words."""

    label: str
    value: float | None = None
    p_value: float | None = None


class Method(WireModel):
    """The method, sample size, and all settings needed to repeat it."""

    name: str
    points: int
    settings: dict[str, Cell] = Field(default_factory=dict)
    # What the method assumes, for a reader who opens the calculation.
    notes: list[str] = Field(default_factory=list)


class Column(WireModel):
    """A governed table column."""

    name: str
    title: str
    type: Literal["number", "string", "boolean"]


class Table(WireModel):
    """Summary rows rendered by the same table as query results."""

    columns: list[Column] = Field(default_factory=list[Column])
    rows: list[Row] = Field(default_factory=list[Row])
    truncated: bool = False


class Result(WireModel):
    """The common Analysis result across all six commands."""

    label: Literal["Analysis"] = "Analysis"
    verdict: str
    strength: Evidence
    confidence: Evidence
    method: Method
    warnings: list[str] = Field(default_factory=list)
    table: Table = Field(default_factory=Table)
