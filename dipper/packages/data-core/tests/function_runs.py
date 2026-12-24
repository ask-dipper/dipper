"""Call the functions Dipper ships as a run does, and read their tables."""

from typing import TYPE_CHECKING, cast

import pandas as pd
from dipper_data_core.functions.library import function

if TYPE_CHECKING:
    from collections.abc import Sequence

type Label = str | float | bool | pd.Timestamp


class Answer:
    """What a function returned."""

    def __init__(self, parts: dict[str, object]) -> None:
        """Keep the parts by name."""
        self.parts = parts

    def table(self, name: str) -> pd.DataFrame:
        """One of the tables."""
        found = self.parts[name]
        assert isinstance(found, pd.DataFrame)
        return found

    def number(self, name: str) -> float:
        """One of the numbers."""
        found = self.parts[name]
        assert isinstance(found, int | float)
        return found

    @property
    def summary(self) -> str:
        """The answer in a sentence."""
        return str(self.parts["summary"])

    @property
    def warnings(self) -> str:
        """Everything it warned about."""
        return " ".join(map(str, cast("Sequence[object]", self.parts.get("warnings", []))))


def stats(name: str, data: pd.DataFrame, **arguments: object) -> Answer:
    """Run one of the statistics."""
    result = function(f"builtins.stats.{name}")(data, **arguments)
    assert isinstance(result, dict)
    return Answer(cast("dict[str, object]", result))


def at(table: pd.DataFrame, column: str, **where: Label) -> object:
    """The value of a column in the one row that matches."""
    for name, value in where.items():
        table = table.loc[table[name].eq(value)]
    assert len(table) == 1, f"{len(table)} rows match {where}"
    return cast("object", table[column].tolist()[0])


def num(table: pd.DataFrame, column: str, **where: Label) -> float:
    """The number of a column in the one row that matches."""
    value = at(table, column, **where)
    assert isinstance(value, int | float)
    return value
