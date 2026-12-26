"""The adoption check takes every table dlt itself creates for a source, and
follows nested rows to any depth (ADR 0113)."""

import re
from collections.abc import Callable
from pathlib import Path
from zoneinfo import ZoneInfo

import dlt
import pytest
from dlt.common.schema.exceptions import SchemaCorruptedException
from dlt.common.schema.typing import TColumnSchema, TTableSchemaColumns
from dlt.destinations.impl.snowflake.factory import SnowflakeTypeMapper
from dlt.destinations.impl.snowflake.sql_client import SnowflakeSqlClient
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.declared_columns import DECLARED
from analytics_ingestion.kit.add_columns import job_client
from analytics_ingestion.kit.adopt import ROOT_COLUMNS, check
from analytics_ingestion.kit.copied_columns import Shape, differences
from analytics_ingestion.kit.schema import column
from analytics_ingestion.kit.tables import Table
from tests.test_kit_coverage import duckdb, ducklake

CROSSED = "has 2 rows whose _dlt_root_id is not the root of their row in "
NO_DAYS = ((), ZoneInfo("UTC"))
Warehouse = Callable[[Path], Pipeline]


def key_of(columns: TTableSchemaColumns) -> tuple[str, ...]:
    return tuple(
        name for name, hint in columns.items() if not hint.get("nullable", True)
    )


@pytest.mark.parametrize(
    ("warehouse", "sources"), [(duckdb, tuple(DECLARED)), (ducklake, ("extensiv",))]
)
def test_every_declared_table_fits_as_dlt_creates_it(
    tmp_path: Path, warehouse: Warehouse, sources: tuple[str, ...]
) -> None:
    declared = {
        f"{source}_{table}".replace(".", "_"): columns
        for source in sources
        for table, columns in DECLARED[source].items()
    }
    pipeline = warehouse(tmp_path)
    _ = pipeline.run(
        [
            dlt.resource(
                [dlt.mark.materialize_table_schema()],
                name=name,
                columns=columns,
                primary_key=key_of(columns),
                write_disposition="merge",
            )
            for name, columns in declared.items()
        ]
    )
    tables = [Table(name, key_of(held), None, "") for name, held in declared.items()]
    found = check((pipeline.destination, "raw"), tables, declared, NO_DAYS)

    assert found.problems == []
    assert set(found.rows) == set(declared)


ORDERS = Table(
    "orders",
    ("id",),
    "day",
    "Orders.",
    nested={"orders__lines__taxes": [], "orders__lines": []},
)


def problems(root: Path, warehouse: Warehouse, change: str) -> list[str]:
    """What the check finds in two orders, each with a line that has a tax."""
    pipeline = warehouse(root)
    lines = [{"sku": "s", "taxes": [{"rate": 1}]}]
    orders = dlt.resource(
        [{"id": 1, "lines": lines}, {"id": 2, "lines": lines}],
        name="orders",
        primary_key="id",
        write_disposition="merge",
    )
    _ = pipeline.run(orders)
    with pipeline.sql_client() as opened:
        _ = opened.execute_sql(change)
    return check((pipeline.destination, "raw"), [ORDERS], {}, NO_DAYS).problems


@pytest.mark.parametrize("warehouse", [duckdb, ducklake])
@pytest.mark.parametrize(
    ("change", "says"),
    [
        ("select 1", []),
        (
            (
                "update raw.orders__lines__taxes as tax set _dlt_root_id = o._dlt_id "
                "from raw.orders as o where o._dlt_id != tax._dlt_root_id"
            ),
            ["orders__lines__taxes " + CROSSED + "orders__lines"],
        ),
        (
            "drop table raw.orders__lines",
            ["orders__lines__taxes has rows, but orders__lines is missing"],
        ),
    ],
)
def test_a_deeper_row_names_the_root_of_its_parent(
    tmp_path: Path, warehouse: Warehouse, change: str, says: list[str]
) -> None:
    assert problems(tmp_path, warehouse, change) == says


def on_snowflake(kind: str, *size: int, name: str = "AT") -> TTableSchemaColumns:
    """A column as dlt reads it from Snowflake, beside dlt's own."""
    mapper = SnowflakeTypeMapper(dlt.destinations.snowflake().capabilities())
    precision, scale = size or (None, None)
    read = mapper.from_destination_type(kind, precision, scale)
    own = {
        column_: column(column_, "text", nullable=False)
        for column_ in ("_DLT_ID", "_DLT_LOAD_ID")
    }
    return {**own, name: {"name": name, "nullable": True, **read}}


@pytest.mark.parametrize(
    ("stored", "wrong"),
    [
        (on_snowflake("TIMESTAMP_LTZ"), []),
        (on_snowflake("TIMESTAMP_TZ"), []),
        (
            on_snowflake("TIMESTAMP_NTZ"),
            ["at is a timestamp without a time zone, not with one"],
        ),
        (
            on_snowflake("TIMESTAMP_TZ", name="at"),
            ["at is spelled at, which a load doesn't use"],
        ),
    ],
)
def test_snowflake_columns_are_judged_as_dlt_reads_them(
    stored: TTableSchemaColumns, wrong: list[str]
) -> None:
    shape = Shape({"at": column("at", "timestamp", nullable=True)}, (), ROOT_COLUMNS)

    assert differences(shape, stored, upper_case=True) == ([], wrong)


def test_a_snowflake_number_holds_a_declared_bigint() -> None:
    shape = Shape({"at": column("at", "bigint", nullable=True)}, (), ROOT_COLUMNS)

    stored = on_snowflake("NUMBER", 19, 0)
    assert differences(shape, stored, upper_case=True) == ([], [])


# A column's name, its type as DESCRIBE TABLE gives it, and whether it is nullable.
Described = tuple[str, str, bool]
OWN: list[Described] = [
    # dlt gives its own ids a length in some tables and none in others.
    ("_DLT_ID", "VARCHAR(64)", False),
    ("_DLT_LOAD_ID", "VARCHAR(16777216)", False),
]


def snowflake_check(
    monkeypatch: pytest.MonkeyPatch,
    tables: dict[str, list[Described]],
    declared: dict[str, TTableSchemaColumns],
) -> list[str]:
    """What the check finds in empty Snowflake ``tables``. Only the answers are
    made up: dlt's own Snowflake client builds the queries and reads the columns."""

    def information(table: str, held: Described) -> tuple[object, ...]:
        name, kind, nullable = held
        base, *size = kind.replace("(", " ").replace(",", " ").rstrip(")").split()
        # INFORMATION_SCHEMA calls a VARCHAR TEXT, and leaves out its length here.
        base = "TEXT" if base == "VARCHAR" else base
        digits = [int(part) for part in size] if base == "NUMBER" else [None, None]
        return (table, name, base, "YES" if nullable else "NO", *digits)

    def answer(
        _self: SnowflakeSqlClient, sql: str, *_args: object, **_kwargs: object
    ) -> list[tuple[object, ...]]:
        if "INFORMATION_SCHEMA" in sql:
            return [
                information(name.upper(), held)
                for name, columns in tables.items()
                for held in columns
            ]
        if described := re.fullmatch(r'describe table "RAW"\."(\w+)"', sql):
            return [
                (name, kind, "COLUMN", "Y" if nullable else "N")
                for name, kind, nullable in tables[described[1].lower()]
            ]
        assert sql.startswith("select count"), sql
        return [(0, 0)]

    def nothing(_self: SnowflakeSqlClient) -> None:
        """Open or close no connection."""

    monkeypatch.setattr(SnowflakeSqlClient, "open_connection", nothing)
    monkeypatch.setattr(SnowflakeSqlClient, "close_connection", nothing)
    monkeypatch.setattr(SnowflakeSqlClient, "execute_sql", answer)
    found = check(
        (OFFLINE, "raw"),
        [Table(name, key_of(declared[name]), None, "") for name in tables],
        declared,
        NO_DAYS,
    )
    return found.problems


OFFLINE = dlt.destinations.snowflake(
    credentials="snowflake://nobody:none@nowhere/db?warehouse=none&role=none"
)


def test_every_declared_table_fits_as_dlt_types_it_for_snowflake(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    declared = {
        f"{source}_{table}".replace(".", "_"): columns
        for source, tables in DECLARED.items()
        for table, columns in tables.items()
    }
    mapper = SnowflakeTypeMapper(OFFLINE.capabilities())

    def described(name: str, hint: TColumnSchema) -> Described:
        kind = mapper.to_destination_type(hint)
        # What Snowflake makes of a VARCHAR given no length.
        kind = "VARCHAR(16777216)" if kind == "VARCHAR" else kind
        return (name.upper(), kind, hint.get("nullable") is not False)

    tables = {
        table: [*(described(*held) for held in columns.items()), *OWN]
        for table, columns in declared.items()
    }

    assert snowflake_check(monkeypatch, tables, declared) == []


@pytest.mark.parametrize("extra", ["EMAIL", "NOTE"])
@pytest.mark.parametrize("load_spelling_last", [True, False])
def test_snowflake_columns_that_differ_only_in_case_are_refused(
    monkeypatch: pytest.MonkeyPatch, extra: str, *, load_spelling_last: bool
) -> None:
    declared = {"people": {"email": column("email", "text", nullable=True)}}
    pair: list[Described] = [
        (extra.lower(), "VARCHAR(16777216)", True),
        (extra, "VARCHAR(16777216)", True),
    ]
    others: list[Described] = (
        [] if extra == "EMAIL" else [("EMAIL", "VARCHAR(16777216)", True)]
    )
    stored = [*(pair if load_spelling_last else pair[::-1]), *others, *OWN]

    both = f"{extra} and {extra.lower()}"
    assert snowflake_check(monkeypatch, {"people": stored}, declared) == [
        f"people: {both} differ only in case, so a load can't tell them apart"
    ]


def test_dlt_refuses_snowflake_columns_that_differ_only_in_case() -> None:
    """Why the check refuses them, even those a source doesn't declare."""
    client = job_client(
        OFFLINE, "raw", {"people": {"id": column("id", "bigint", nullable=False)}}
    )
    stored = {
        name: column(name, "text", nullable=True) for name in ("ID", "NOTE", "note")
    }

    with pytest.raises(SchemaCorruptedException, match="colliding names"):
        _ = client.schema.get_new_table_columns(
            "people",
            stored,
            case_sensitive=client.capabilities.generates_case_sensitive_identifiers(),
        )


@pytest.mark.parametrize(
    ("kind", "declared_length", "fits"),
    [
        ("VARCHAR(50)", None, False),
        ("VARCHAR(16777216)", None, True),
        ("VARCHAR(134217728)", None, True),
        ("VARCHAR(50) COLLATE 'en-ci'", None, False),
        ("VARCHAR(39)", 40, False),
        ("VARCHAR(40)", 40, True),
        # An answer that gives no length proves nothing.
        ("VARCHAR", None, True),
    ],
)
def test_a_snowflake_varchar_holds_the_text_a_load_writes(
    monkeypatch: pytest.MonkeyPatch,
    kind: str,
    declared_length: int | None,
    *,
    fits: bool,
) -> None:
    email = column("email", "text", nullable=True)
    if declared_length is not None:
        email["precision"] = declared_length
    # A source's own undeclared column may be any length: no load writes it.
    stored: list[Described] = [("EMAIL", kind, True), ("NOTE", "VARCHAR(5)", True)]

    found = snowflake_check(
        monkeypatch, {"people": [*stored, *OWN]}, {"people": {"email": email}}
    )

    says = "people: email holds shorter text than its declared column"
    assert found == ([] if fits else [says])
