"""The adapters that load a client's serving warehouse (ADR 0122).

Development and production load the warehouse client.yaml names. Everything a
loader must know about one is its ``WarehouseAdapter``: which database it
writes, which credential files it reads and which dlt destination it is. To
support another warehouse, add a module beside ``snowflake`` and an entry in
``ADAPTERS``; loads, drops and checks reach it through ``kit.runtime.target``.

What differs in a warehouse's SQL stays with the code that writes that SQL,
such as ``kit.tables``.
"""

from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Protocol

import dlt
from analytics_client_config import Warehouse

from analytics_ingestion.kit.warehouses import snowflake

# Each adapter's dlt destination. dlt types a destination by its own settings,
# so another warehouse joins as a union: ``snowflake | bigquery``.
WarehouseDestination = dlt.destinations.snowflake


class WarehouseAdapter(Protocol):
    """One warehouse, reached with one environment's credentials."""

    @property
    def database(self) -> str:
        """The database the loads write, as its SQL names it."""
        ...

    def credential_files(self) -> list[tuple[str, Path]]:
        """Each secret file it reads, with the variable that names the file.
        A source is checked against these before it reads anything."""
        ...

    def destination(self) -> WarehouseDestination:
        """The dlt destination. It must not connect: definitions build it."""
        ...


ADAPTERS: Mapping[Warehouse, Callable[[Mapping[str, str]], WarehouseAdapter]] = {
    "snowflake": snowflake.from_env,
}
