"""Spike checks. Assumes run.sh has loaded batch 1, run dbt, and started Cube."""

import os
import subprocess
import sys
import threading
import time

import lake
from lake import check, cube

results = []
ENV = {**os.environ, "LAKE_DATA_PATH": lake.DATA_PATH}


def direct(sql):
    return lake.connect().execute(sql).fetchall()[0]


def totals():
    r = cube({"measures": ["orders.count", "orders.net_revenue"]})
    row = r["data"][0]
    used = list(r.get("usedPreAggregations", {}).keys())
    return (int(row["orders.count"]), int(row["orders.net_revenue"])), used


def view_count():
    r = cube({"measures": ["stg_orders.count"]}, cache="no-cache")  # straight to the lake
    return int(r["data"][0]["stg_orders.count"])


def run(cmd, cwd=lake.ROOT):
    subprocess.run(cmd, cwd=cwd, env=ENV, check=True, capture_output=True)


print("\n== 1. Cube reads what dlt + dbt wrote ==")
expected = direct("select count(*), sum(net_cents) from lake.marts.fct_orders")
got, used = totals()
results.append(check("totals match DuckDB", got == expected, f"cube={got} duckdb={expected}"))
results.append(check("served from pre-aggregation in Cube Store", bool(used), ", ".join(used)))

r = cube({
    "measures": ["orders.net_revenue"],
    "dimensions": ["orders.channel"],
    "timeDimensions": [{"dimension": "orders.ordered_at", "granularity": "month",
                        "dateRange": ["2026-01-01", "2026-03-31"]}],
})
results.append(check("by channel x month uses pre-aggregation",
                     bool(r.get("usedPreAggregations")) and len(r["data"]) == 9,
                     f"{len(r['data'])} rows"))

r = cube({"measures": ["orders.count"], "filters": [
    {"member": "orders.order_id", "operator": "equals", "values": ["b1-42"]}]})
results.append(check("ad hoc query outside pre-aggregation hits the lake",
                     r["data"][0]["orders.count"] == "1" and not r.get("usedPreAggregations")))

vc = view_count()
results.append(check("cube over a dbt view works", vc == expected[0], f"{vc}"))

print("\n== 2. Two writers + Cube reading, no lock ==")
before = view_count()
opened, committed = threading.Event(), threading.Event()


def slow_writer():
    con = lake.connect()
    con.execute("BEGIN")
    con.execute("""insert into lake.raw.orders
                     (order_id, ordered_at, channel, amount_cents, refund_cents, _dlt_load_id, _dlt_id)
                   select 'w-' || i, timestamp '2026-11-04 12:00', 'web', 1000, 0, 'writer-a', 'w-' || i
                   from range(500) t(i)""")
    opened.set()
    time.sleep(12)
    con.execute("COMMIT")
    committed.set()


t = threading.Thread(target=slow_writer, daemon=True)
t.start()
if not opened.wait(30):
    sys.exit("writer A never opened its transaction")
print("      writer A: transaction open (500 rows, not committed), holding 12s")

t0 = time.time()
run([sys.executable, "load.py", "2"])  # writer B: dlt appends 1,000 rows to the same table
results.append(check("writer B (dlt) commits while writer A holds an open transaction",
                     not committed.is_set(), f"{time.time() - t0:.1f}s"))

mid = [view_count() for _ in range(3)]
results.append(check("Cube answers during the open write, sees B but not A's uncommitted rows",
                     all(m == before + 1000 for m in mid) and not committed.is_set(),
                     f"before={before} during={mid}"))
t.join(60)
after = view_count()
results.append(check("both writes land; Cube sees A's rows after commit",
                     after == before + 1500, f"after={after}"))

print("\n== 3. Fresh data after dbt, via snapshot refresh key ==")
run([os.path.join(lake.ROOT, ".venv/bin/dbt"), "run", "--profiles-dir", "."],
    cwd=os.path.join(lake.ROOT, "dbt"))
expected = direct("select count(*), sum(net_cents) from lake.marts.fct_orders")
t0 = time.time()
lake.build_pre_aggregation("orders.daily_by_channel")
results.append(check("pre-aggregation rebuild triggered via jobs API", True, f"{time.time() - t0:.1f}s"))
got, used = totals()
results.append(check("pre-aggregation serves the new numbers", got == expected and bool(used),
                     f"cube={got} duckdb={expected}"))

print("\n== 4. Maintenance keeps format 1.0 and Cube keeps working ==")
files = lambda: direct(f"select count(*) from glob('{lake.DATA_PATH}**/*.parquet')")[0]
n_before = files()
con = lake.connect()
con.execute("CHECKPOINT lake")
n_checkpoint = files()
# CHECKPOINT keeps replaced files until their snapshots expire. Production would
# keep a retention window (e.g. 7 days of undo); the spike expires everything.
con.execute("CALL ducklake_expire_snapshots('lake', older_than => now())")
con.execute("CALL ducklake_cleanup_old_files('lake', cleanup_all => true)")
con.close()
n_after = files()
results.append(check("CHECKPOINT + expire + cleanup removes replaced files", n_after < n_checkpoint,
                     f"parquet files {n_before} -> {n_checkpoint} after CHECKPOINT -> {n_after} after cleanup"))
v = lake.catalog_version()
results.append(check("catalog still format 1.0", v == "1.0", v))
vc = view_count()
results.append(check("Cube reads the lake after maintenance", vc == expected[0], f"{vc}"))
lake.build_pre_aggregation("orders.daily_by_channel")
got2, _ = totals()
results.append(check("pre-aggregation rebuilds from compacted files", got2 == expected, f"{got2}"))

print("\n== 5. Small writes are inlined; read-only logins read them ==")
INLINED_ROWS = ("select coalesce(sum((xpath('/row/c/text()', query_to_xml(format("
                "'select count(*) as c from lake.%I', table_name), false, true, '')))[1]::text::int), 0) "
                "from information_schema.tables where table_schema = 'lake' "
                "and table_name like 'ducklake_inlined_data%' and table_name <> 'ducklake_inlined_data_tables'")
# DuckLake creates one inlined-data table per lake table, eagerly, each time a table is created.
NO_DEFAULT_DENIED = ("select count(*) from information_schema.tables where table_schema = 'lake' "
                     "and table_name like 'ducklake_inlined_data%' "
                     "and not has_table_privilege('reader_nodefault', 'lake.' || table_name, 'SELECT')")
before, n_before = view_count(), files()
con = lake.connect()  # DuckDB 1.5.6, the version dlt and dbt run
con.execute("""insert into lake.raw.orders
                 (order_id, ordered_at, channel, amount_cents, refund_cents, _dlt_load_id, _dlt_id)
               select 'i-' || i, timestamp '2026-11-05 10:00', 'web', 1000, 0, 'inline', 'i-' || i
               from range(5) t(i)""")
con.close()
inlined = int(lake.psql(INLINED_ROWS))
results.append(check("a 5-row insert lands in the catalog, not in a Parquet file",
                     inlined == 5 and files() == n_before,
                     f"inlined rows={inlined}, parquet files {n_before} -> {files()}"))
vc = view_count()
results.append(check("Cube (DuckDB 1.5.5, read-only login) reads inlined rows", vc == before + 5,
                     f"before={before} after={vc}"))

con = lake.connect(user="reader", read_only=True)
n = con.execute("select count(*) from lake.staging.stg_orders").fetchall()[0][0]
con.close()
results.append(check("read-only login reads inlined rows from DuckDB 1.5.6", n == before + 5, f"{n}"))

raised, msg = lake.fails(lake.connect(user="reader_nodefault", read_only=True),
                         "select count(*) from lake.staging.stg_orders")
denied = int(lake.psql(NO_DEFAULT_DENIED))  # DuckDB hides Postgres's "permission denied"
results.append(check("without default privileges, a login can't read tables DuckLake adds later",
                     raised and denied > 0, f"{msg}; inlined tables it can't read: {denied}"))

raised, msg = lake.fails(lake.connect(user="reader"), """insert into lake.raw.orders
    (order_id, ordered_at, channel, amount_cents, refund_cents, _dlt_load_id, _dlt_id)
    values ('x', now(), 'web', 1, 0, 'x', 'x')""")
results.append(check("read-only login can't write, even when attached without READ_ONLY",
                     raised and view_count() == before + 5, msg))

con = lake.connect()
con.execute("CHECKPOINT lake")
con.close()
left = int(lake.psql(INLINED_ROWS))
vc = view_count()
results.append(check("CHECKPOINT moves inlined rows to Parquet; Cube still counts them",
                     left == 0 and vc == before + 5, f"inlined rows left={left}, cube={vc}"))

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
