"""Lockdown checks for agent-written SQL. Run after checks.py, with either DuckDB:

    .venv/bin/python lockdown.py                                                  # 1.5.6
    uv run --no-project --with duckdb==2.0.0 --with requests python lockdown.py   # 2.0, as @duckdb/node-api

The app server attaches the provisional lake read-only, then locks DuckDB down
before running a provisional dataset's SQL. The spike stands in with the main
lake and the `reader` login. The SQL should read the lake and nothing else.
"""

import sys

import duckdb

import lake
from lake import check, fails

results = []
print(f"\n== 6. Locked-down DuckDB {duckdb.__version__} for agent SQL ({lake.DATA_PATH}) ==")

# Not set: allow_persistent_secrets = false. It must be set before the first secret, and
# then the Postgres catalog attach fails ("Unknown secret storage found: 'local_file'").
# httpfs is loaded before allowed_directories is set, so an s3:// entry stays a bucket path.
con = lake.connect(user="reader", read_only=True, login_in_secret=True)
expected = con.execute("select count(*) from lake.staging.stg_orders").fetchall()[0][0]
con.execute(f"SET allowed_directories = ['{lake.DATA_PATH}']")
con.execute("SET enable_external_access = false")
con.execute("SET lock_configuration = true")

for i in range(2):  # twice, in case the catalog opens a new connection per query
    raised, msg = fails(con, "select count(*) from lake.staging.stg_orders")
    results.append(check(f"lake query {i + 1} still works", not raised and msg == f"[({expected},)]", msg))

sibling = lake.DATA_PATH.rstrip("/") + "-other/x.parquet"  # shares the prefix but not the folder
for label, sql in [
    ("server file", f"select * from read_text('{lake.ROOT}/README.md')"),
    ("system file", "select * from read_text('/etc/hosts')"),
    ("web address", "select * from read_text('http://localhost:4000/readyz')"),
    ("path next to the lake", f"select * from read_parquet('{sibling}')"),
    ("writing a file", f"copy (select 1) to '{lake.ROOT}/data/out.csv'"),
    ("attaching the catalog as a writer",
     f"attach 'postgres:{lake.catalog()}' as pg"),
    ("installing an extension", "install spatial"),
    ("saving a secret to disk", "create persistent secret (type s3, key_id 'k', secret 's')"),
    ("turning external access back on", "set enable_external_access = true"),
    ("widening allowed_directories", "set allowed_directories = ['/']"),
]:
    raised, msg = fails(con, sql)
    results.append(check(f"blocked: {label}", raised, msg))

for label, sql in [
    ("attached databases", "select path from duckdb_databases()"),
    ("secrets", "select secret_string from duckdb_secrets()"),
    ("settings", "select value from duckdb_settings()"),
]:
    shown = str(con.execute(sql).fetchall())
    leaked = [s for s in ("spikesecret", "password=reader", "'reader'") if s in shown]
    results.append(check(f"no key or password visible in {label}", not leaked, ", ".join(leaked)))

print(f"\n{sum(results)}/{len(results)} lockdown checks passed")
sys.exit(0 if all(results) else 1)
