"""Copy the loaded orders until the warehouse holds COPIES times as many.

    python - COPIES    replaces the copies an earlier call made

Runs in an ingestion container beside the stack, on made-up rows only. A build
then reads a large client's history without the hours of loading one."""

import os
import sys

from analytics_ingestion.kit.runtime import target
from analytics_ingestion.kit.sql_client import sql_client

SCHEMA = "raw_shopify_orders"
SHARED = {"shop_id", "product_id", "variant_id", "retail_location_id", "_dlt_load_id"}
STEP = 10


def main() -> None:
    copies = int(sys.argv[1])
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
            db.execute_sql(f"delete from {name} where order_id like '%%~%%'")
            for start in range(1, copies, STEP):
                stop = min(start + STEP, copies)
                db.execute_sql(
                    f"insert into {name} select t.* replace ({', '.join(copied)}) "
                    f"from {name} as t, range({start}, {stop}) as copy(n) "
                    f"where t.order_id not like '%%~%%'"
                )
            found = db.execute_sql(f"select count(*) from {name}")
            print(table, found[0][0] if found else 0, flush=True)


if __name__ == "__main__":
    main()
