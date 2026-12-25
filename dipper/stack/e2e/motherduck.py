#!/usr/bin/env python3
"""Make, age or drop the disposable MotherDuck database of `pnpm e2e --motherduck`.

It runs in the scratch stack's ingestion image, with the token in a mounted file.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

import duckdb

TOKEN = Path("/run/secrets/motherduck_token")
# What the fixture table's two rows add up to.
TOTAL = 155


class CheckFailedError(Exception):
    """The database did not do what a lake does."""

    def __init__(self, what: str) -> None:
        """Say what it did not do."""
        super().__init__(f"MotherDuck did not pass the check of {what}.")


def create(warehouse: duckdb.DuckDBPyConnection, database: str) -> None:
    """Make the database, and a small table that no source loads."""
    warehouse.execute(f"CREATE DATABASE {database} (TYPE DUCKLAKE)")
    warehouse.execute(f"CREATE SCHEMA {database}.raw_trim_fixture")
    warehouse.execute(
        f"CREATE TABLE {database}.raw_trim_fixture.current_snapshot AS "
        "SELECT unnest([71, 84]) AS value"
    )


def number(warehouse: duckdb.DuckDBPyConnection, query: str) -> int:
    """Read the one number a query returns."""
    row = warehouse.execute(query).fetchone()
    return 0 if row is None or row[0] is None else int(row[0])


def expire(warehouse: duckdb.DuckDBPyConnection, database: str) -> None:
    """Read an earlier snapshot, then expire all but the newest: none is old enough at night."""
    snapshots = f"FROM {database}.snapshots()"
    table = f"FROM {database}.raw_trim_fixture.current_snapshot"
    # AT takes a literal, not a subquery, so read the snapshot first.
    earlier = number(warehouse, f"{snapshots} SELECT max(snapshot_id)") - 1
    if number(warehouse, f"{table} AT (VERSION => {earlier}) SELECT sum(value)") != TOTAL:
        what = "time travel"
        raise CheckFailedError(what)
    before = number(warehouse, f"{snapshots} SELECT count(*)")
    warehouse.execute(f"CALL ducklake_expire_snapshots('{database}', older_than => now())")
    if number(warehouse, f"{snapshots} SELECT count(*)") >= before:
        what = "expiry"
        raise CheckFailedError(what)
    if number(warehouse, f"{table} SELECT sum(value)") != TOTAL:
        what = "current rows after expiry"
        raise CheckFailedError(what)


def drop(warehouse: duckdb.DuckDBPyConnection, database: str) -> None:
    """Drop the database and all it holds."""
    warehouse.execute(f"DROP DATABASE IF EXISTS {database}")


STEPS = {"create": create, "expire": expire, "drop": drop}


def main(step: str, database: str) -> None:
    """Run one step on a database this check made, and no other."""
    if not re.fullmatch(r"dipper_e2e_[0-9a-f]{16}", database):
        raise ValueError(database)
    # A setting, never part of the address, which DuckDB repeats in errors.
    settings: dict[str, str | bool | int | float | list[str]] = {
        "motherduck_token": TOKEN.read_text().strip()
    }
    with duckdb.connect("md:", config=settings) as warehouse:
        STEPS[step](warehouse, database)


if __name__ == "__main__":
    main(*sys.argv[1:])
