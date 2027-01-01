"""The adapters that build in a client's serving warehouse (ADR 0123).

dbt reaches a warehouse through the output of its name in
``dbt/profiles.yml``. A ``WarehouseAdapter`` is what this package must know
besides: where the warehouse's database is named, which other variables say
where a build writes, and what to check before dbt starts. To support another
warehouse, add its dbt output and an entry in ``ADAPTERS``.

What differs in a warehouse's SQL goes in the dbt project's dispatched macros
(``<warehouse>__<macro>``), and a warehouse's own shortcut for finding
unchanged builds in a module like ``snowflake_unchanged``.
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from analytics_client_config import ConfigError, Warehouse


@dataclass(frozen=True)
class WarehouseAdapter:
    """One warehouse, as dbt's environment describes it."""

    # The variable that names the database dbt builds in.
    database: str
    # The other variables that say which warehouse a build reads and writes.
    # A kept build is reused only while they stay the same.
    location: tuple[str, ...]
    # Raises ConfigError for a setting dbt would misread.
    check: Callable[[Mapping[str, str]], None]


def _check_snowflake(env: Mapping[str, str]) -> None:
    # dbt's int filter silently turns malformed values into zero.
    threads = env.get("SNOWFLAKE_DBT_THREADS", "8")
    if not threads.isascii() or not threads.isdecimal() or not threads.strip("0"):
        raise ConfigError("SNOWFLAKE_DBT_THREADS must be a positive integer")
    try:
        _ = ZoneInfo(env.get("SNOWFLAKE_DBT_TIME_ZONE", "UTC"))
    except (ValueError, ZoneInfoNotFoundError):
        raise ConfigError("SNOWFLAKE_DBT_TIME_ZONE must be an IANA time zone") from None


ADAPTERS: Mapping[Warehouse, WarehouseAdapter] = {
    "snowflake": WarehouseAdapter(
        database="SNOWFLAKE_DATABASE",
        location=("SNOWFLAKE_ACCOUNT", "SNOWFLAKE_SCHEMA"),
        check=_check_snowflake,
    ),
}
