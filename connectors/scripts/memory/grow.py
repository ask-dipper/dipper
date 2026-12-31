"""Copy the loaded orders until the lake holds FACTOR times as many.

    python - FROM TO    add copies FROM to TO - 1 of every raw orders table

Runs in a container of its own beside the stack, on made-up rows only."""

import os
import sys

from analytics_ingestion.kit.runtime import target
from analytics_ingestion.kit.sql_client import sql_client

SCHEMA = "raw_shopify_orders"
SHARED = {"shop_id", "product_id", "variant_id", "retail_location_id", "_dlt_load_id"}
STEP = 10


def main() -> None:
    first, last = int(sys.argv[1]), int(sys.argv[2])
    destination = target(os.environ, "shopify_orders").destination()
    with sql_client(destination, SCHEMA) as db:
        db.execute_sql("SET memory_limit='500MB'")
        columns = db.execute_sql(
            "select table_name, column_name, data_type from "
            "information_schema.columns where table_schema = %s",
            SCHEMA,
        )
        tables: dict[str, list[str]] = {}
        for table, column, kind in columns or []:
            copied = tables.setdefault(table, [])
            if kind == "VARCHAR" and column.endswith("_id") and column not in SHARED:
                copied.append(f'"{column}" || \'~\' || copy.n as "{column}"')
        for table, copied in sorted(tables.items()):
            if not table.startswith("order") or not copied:
                continue
            name = f'"{SCHEMA}"."{table}"'
            key = "order_id"
            for start in range(first, last, STEP):
                stop = min(start + STEP, last)
                db.execute_sql(
                    f"insert into {name} select t.* replace ({', '.join(copied)}) "
                    f"from {name} as t, range({start}, {stop}) as copy(n) "
                    f"where t.{key} not like '%%~%%'"
                )
            found = db.execute_sql(f"select count(*) from {name}")
            print(table, found[0][0] if found else 0, flush=True)


if __name__ == "__main__":
    main()
