"""Version-mixing checks. Run with DuckDB 2.0, after run.sh:

    uv run --no-project --with duckdb==2.0.0 --with requests python versions.py

A. DuckDB 2.0 writes to the existing 1.0 lake without asking for migration:
   does the lake stay 1.0, and can Cube (DuckDB 1.5.5) still read it?
B. DuckDB 2.0 creates a fresh lake with defaults (format 1.1):
   can DuckDB 1.5.x (the version inside Cube) open it?
"""

import os
import subprocess

import duckdb

import lake
from lake import check

assert duckdb.__version__.startswith("2."), duckdb.__version__
results = []

print(f"\n== A. DuckDB {duckdb.__version__} writes to the 1.0 lake ==")
con = lake.connect()
con.execute("""insert into lake.raw.orders (order_id, ordered_at, channel, amount_cents, refund_cents, _dlt_load_id, _dlt_id)
               select 'v2-' || i, timestamp '2026-11-05 09:00', 'web', 1, 0, 'v2', 'v2-' || i from range(7) t(i)""")
direct = con.execute("select count(*) from lake.staging.stg_orders").fetchall()[0][0]
con.close()
v = lake.catalog_version()
results.append(check("lake still format 1.0 after a DuckDB 2.0 write", v == "1.0", v))
r = lake.cube({"measures": ["stg_orders.count"]}, cache="no-cache")
got = int(r["data"][0]["stg_orders.count"])
results.append(check("Cube (DuckDB 1.5.5) reads rows written by DuckDB 2.0", got == direct, f"{got}"))

print("\n== B. DuckDB 2.0 creates a new lake with default settings ==")
path11 = os.path.join(lake.ROOT, "data", "lake11") + "/"
os.makedirs(path11, exist_ok=True)
con = duckdb.connect()
con.execute("LOAD ducklake; LOAD postgres;")
con.execute(f"ATTACH 'ducklake:postgres:{lake.CATALOG}' AS l11 (DATA_PATH '{path11}', METADATA_SCHEMA 'lake11')")
con.execute("create table l11.t as select 1 as x")
con.close()
v = subprocess.run(["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "lake", "-tAc",
                    "select value from lake11.ducklake_metadata where key = 'version'"],
                   cwd=lake.ROOT, capture_output=True, text=True).stdout.strip()
results.append(check("new lake defaults to format 1.1", v.startswith("1.1"), v))

# Open it with the spike venv's DuckDB 1.5.6, standing in for Cube's 1.5.5.
probe = f"""
import duckdb
con = duckdb.connect(); con.execute('LOAD ducklake; LOAD postgres;')
try:
    con.execute("ATTACH 'ducklake:postgres:{lake.CATALOG}' AS l11 (DATA_PATH '{path11}', METADATA_SCHEMA 'lake11', READ_ONLY)")
    print('OPENED', con.execute('select * from l11.t').fetchall())
except Exception as e:
    print('REFUSED', type(e).__name__, str(e).splitlines()[0][:160])
"""
out = subprocess.run([os.path.join(lake.ROOT, ".venv/bin/python"), "-c", probe],
                     capture_output=True, text=True).stdout.strip()
results.append(check("DuckDB 1.5.x refuses a 1.1 lake (expected lockout)", out.startswith("REFUSED"), out))

print(f"\n{sum(results)}/{len(results)} version checks behaved as expected")
