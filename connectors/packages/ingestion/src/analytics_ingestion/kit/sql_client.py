"""A dlt SQL client on a warehouse, for reading what it holds."""

from __future__ import annotations

import dlt
from dlt.common.destination import TDestinationReferenceArg
from dlt.common.schema import Schema
from dlt.destinations.sql_client import SqlClientBase


def sql_client(
    destination: TDestinationReferenceArg, dataset: str
) -> SqlClientBase[object]:
    """Open a dlt SQL client on ``dataset`` of ``destination``."""
    return dlt.dataset(destination, dataset, Schema("connectors")).sql_client
