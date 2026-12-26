"""Whether a copied raw table's columns can take what its source loads, and
keep what staging reads (ADR 0115).

dlt adds a column a table lacks and changes nothing else, so a stored column
that is stricter, narrower or of another kind than a load's stays that way:
either every later load fails, or a value comes out wrong.
"""

import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass

from dlt.common.schema.typing import TColumnSchema, TTableSchemaColumns

from analytics_ingestion.kit.schema import DECIMAL_PRECISION, DECIMAL_SCALE

# DuckDB's integers narrower than dlt's own, by the bits dlt calls their precision.
_NARROW_INTEGERS = {"TINYINT": 8, "SMALLINT": 16, "INTEGER": 32}
_BIGINT_BITS = 64
# What Snowflake gives a VARCHAR without a length, as dlt declares unsized text.
_UNSIZED_TEXT = 16_777_216


@dataclass(frozen=True)
class Shape:
    """The columns a load writes to a table: those its source declares, none
    if dlt infers them, the table's key, and dlt's own."""

    declared: TTableSchemaColumns
    key: Sequence[str]
    own: Sequence[str]

    def may_be_empty(self, name: str) -> bool:
        """Whether a load can leave ``name`` without a value. dlt makes a key
        column required unless its source says otherwise."""
        if name in self.own:
            return False
        nullable = self.declared.get(name, {}).get("nullable")
        return name not in self.key if nullable is None else nullable


def with_duckdb_types(
    stored: TTableSchemaColumns, described: Sequence[Sequence[object]]
) -> TTableSchemaColumns:
    """``stored`` with what dlt leaves out when it reads a column from DuckDB: a
    timestamp without a time zone, and an integer's size. ``described`` is what
    ``DESCRIBE`` returns, a column's name and type first."""
    exact = dict(stored)
    for described_name, described_type, *_ in described:
        name, kind = str(described_name), str(described_type).upper()
        if name not in exact:
            continue
        if kind.startswith("TIMESTAMP") and not kind.endswith("WITH TIME ZONE"):
            exact[name] = {**exact[name], "timezone": False}
        elif bits := _NARROW_INTEGERS.get(kind):
            exact[name] = {**exact[name], "precision": bits}
    return exact


def with_snowflake_lengths(
    stored: TTableSchemaColumns, described: Sequence[Sequence[object]]
) -> TTableSchemaColumns:
    """``stored`` with what dlt leaves out when it reads a column from Snowflake:
    how many characters a text holds. ``described`` is what ``DESCRIBE TABLE``
    returns, a column's name and type first."""
    exact = dict(stored)
    for described_name, described_type, *_ in described:
        name = str(described_name)
        # A collation may follow the length.
        sized = re.match(r"VARCHAR\((\d+)\)", str(described_type))
        if sized and name in exact:
            exact[name] = {**exact[name], "precision": int(sized[1])}
    return exact


def by_name(stored: TTableSchemaColumns) -> TTableSchemaColumns:
    """``stored``, whose names are as the warehouse spells them, by the names a
    schema gives them. Of names that differ only in case, the upper-case one
    counts, whatever their order."""
    ordered = sorted(stored.items(), key=lambda held: (held[0].isupper(), held[0]))
    return {name.lower(): hint for name, hint in ordered}


def _clashes(spelled: Sequence[str]) -> list[str]:
    """Names that differ only in case. dlt compares names without it on
    Snowflake, so it fails a load that meets two, declared or not."""
    alike: dict[str, list[str]] = {}
    for name in sorted(spelled):
        alike.setdefault(name.casefold(), []).append(name)
    return [
        f"{' and '.join(names)} differ only in case, so a load can't tell them apart"
        for names in alike.values()
        if len(names) > 1
    ]


def differences(
    shape: Shape, held: TTableSchemaColumns, *, upper_case: bool
) -> tuple[list[str], list[str]]:
    """The columns a table lacks, and what is wrong with those it has, by the
    names the warehouse spells them with. ``upper_case`` is whether it holds a
    load's names in upper case, so another spelling is another column."""
    wanted = {*shape.declared, *shape.key, *shape.own}
    stored = by_name(held)
    wrong = _clashes(list(held))
    wrong += [
        f"{name} is spelled {spelled}, which a load doesn't use"
        for name, hint in stored.items()
        if name in wanted
        and upper_case
        and (spelled := hint.get("name", "")) != name.upper()
    ]
    for name, hint in shape.declared.items():
        if name in stored:
            wrong += _type_differs(name, stored[name], hint)
    # Without declared columns, only a load can tell which it leaves empty.
    if shape.declared:
        wrong += [
            f"{name} is NOT NULL, but a load can leave it empty"
            for name, hint in stored.items()
            if not hint.get("nullable", True) and shape.may_be_empty(name)
        ]
    return sorted(wanted - set(stored)), wrong


def _type_differs(
    name: str, stored: TColumnSchema, wanted: TColumnSchema
) -> Iterator[str]:
    kind = wanted.get("data_type")
    if kind is None:
        return
    if stored.get("data_type") != kind:
        yield f"{name} is {stored.get('data_type')}, not {kind}"
    elif kind == "timestamp":
        # Staging would read it in a session's time zone, not as UTC.
        if wanted.get("timezone", True) and not stored.get("timezone", True):
            yield f"{name} is a timestamp without a time zone, not with one"
    elif kind == "decimal" and _narrower(stored, wanted):
        yield f"{name} holds fewer digits than its declared decimal"
    elif kind == "bigint" and _bits(stored) < _bits(wanted):
        yield f"{name} holds smaller numbers than its declared bigint"
    elif kind == "text" and _shorter(stored, wanted):
        yield f"{name} holds shorter text than its declared column"


def _bits(hint: TColumnSchema) -> int:
    return hint.get("precision") or _BIGINT_BITS


def _shorter(stored: TColumnSchema, wanted: TColumnSchema) -> bool:
    """Whether a stored text is known to hold fewer characters than the column
    dlt would make for the wanted one."""
    held = stored.get("precision")
    return held is not None and held < (wanted.get("precision") or _UNSIZED_TEXT)


def _narrower(stored: TColumnSchema, wanted: TColumnSchema) -> bool:
    """Whether a stored decimal would round or refuse a value the wanted one
    holds. dlt leaves out a precision that is its default."""
    size = [
        (hint.get("precision") or DECIMAL_PRECISION, hint.get("scale", DECIMAL_SCALE))
        for hint in (stored, wanted)
    ]
    [(held, places), (needed, wanted_places)] = [(p, s or 0) for p, s in size]
    return places < wanted_places or held - places < needed - wanted_places
