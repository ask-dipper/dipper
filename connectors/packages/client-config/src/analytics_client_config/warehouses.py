"""The serving warehouses client.yaml may name (ADR 0122).

Each is one entry here and one adapter in each package that reaches it:
``analytics_ingestion.kit.warehouses`` loads it and
``analytics_transformations.warehouses`` builds in it. Its Compose overlay is
``deploy/compose/<name>.yaml`` and its dbt output has the same name in
``dbt/profiles.yml``. Tests hold each registry to ``WAREHOUSES``, so a
warehouse added here and nowhere else fails them.
"""

from typing import Literal, get_args

Warehouse = Literal["snowflake"]
WAREHOUSES: tuple[Warehouse, ...] = get_args(Warehouse)
