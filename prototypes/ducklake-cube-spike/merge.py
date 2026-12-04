"""Section 7: dlt's delete-insert merge and insert-from-staging replace on DuckLake.

Assumes run.sh has started Postgres (and the S3 server) and created the catalog.
Orders are shaped like the Shopify pipe's: a composite key, nested lines and
refunds two levels deep, exact decimals. Each write is watched by a reader on
another connection, and failures are injected inside dlt's follow-up SQL, to
see whether readers or a failed load can see a table half changed.

dlt 1.32 wraps a follow-up SQL job in a transaction only when its SQL holds
CREATE, ALTER, or DROP, unless the destination sets `supports_transactions`,
which DuckDB and DuckLake don't. So each write runs twice: with dlt's defaults,
and with `supports_transactions=True`.
"""

import datetime as dt
import os
import sys
import threading
import time
from collections import Counter
from contextlib import contextmanager
from decimal import Decimal

import dlt
from dlt.destinations.impl.ducklake.sql_client import DuckLakeSqlClient

from lake import check, connect, dlt_destination

N = 20_000          # orders in the first load
COPY = 100_000      # rows in a full copy
T0 = dt.datetime(2026, 1, 1, tzinfo=dt.UTC)
TX = {"supports_transactions": True}
results = []
_con = None


def one(sql, *params):
    global _con
    _con = _con or connect()
    return _con.execute(sql, params).fetchone()


class Watcher:
    """Reads one snapshot of several counts in a loop on its own connection while a load runs."""

    def __init__(self, sql):
        self.sql, self.seen, self.errors = sql, Counter(), Counter()
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self.run, daemon=True)

    def run(self):
        con = connect()
        while not self.stop.is_set():
            try:
                self.seen[tuple(con.execute(self.sql).fetchone())] += 1
            except Exception as e:  # noqa: BLE001 - recorded and reported
                self.errors[f"{type(e).__name__}: {str(e).splitlines()[0][:90]}"] += 1
        con.close()

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.stop.set()
        self.thread.join()

    def states(self):
        return set(self.seen)

    def __str__(self):
        return f"{sum(self.seen.values())} reads saw {sorted(self.seen, key=str)}" + \
            (f", errors {dict(self.errors)}" if self.errors else "")


@contextmanager
def fail_before_insert(dataset, table):
    """Make dlt's follow-up SQL fail just before it inserts into dataset.table (not its staging copy).

    The job's statements then run one at a time instead of as one batch, inside whatever
    transaction dlt opened for the job, so a statement that ran before the failure stays
    committed only if dlt opened none."""
    original = DuckLakeSqlClient.execute_many
    target = f'"{dataset}"."{table}"'
    fired = []

    def execute_many(self, statements, *args, **kwargs):
        for s in statements:
            head = s.strip().split("SELECT", 1)[0]
            if head.upper().startswith("INSERT INTO") and target in head:
                fired.append(s)
                self.execute_sql("SELECT error('injected failure')")
            self.execute_sql(s, *args, **kwargs)

    DuckLakeSqlClient.execute_many = execute_many
    try:
        yield fired
    finally:
        DuckLakeSqlClient.execute_many = original


def run_failing(p, data):
    try:
        p.run(data)
    except Exception as e:  # noqa: BLE001 - the injected failure
        return type(e).__name__
    return None


def pipeline(name, caps):
    return dlt.pipeline(pipeline_name=name, destination=dlt_destination(**caps),
                        dataset_name=name, pipelines_dir="data/dlt")


def mode(caps):
    return "transactions on" if caps else "dlt defaults"


# ---------- whole orders: delete-insert with nested tables ----------

def order(i, lines=3, refunded=None, total=None, minutes=0):
    refunded = (i % 5 == 0) if refunded is None else refunded
    return {
        "shop_id": "gid://shopify/Shop/1",
        "order_id": f"gid://shopify/Order/{i}",
        "updated_at": T0 + dt.timedelta(minutes=minutes),
        "total": total if total is not None else Decimal(f"{i % 997}.{i % 100:02d}"),
        "line_items": [{"line_id": f"{i}-{k}", "quantity": 1, "price": Decimal("9.99")} for k in range(lines)],
        "refunds": [{"refund_id": f"{i}-r", "refund_line_items": [{"line_id": f"{i}-0", "amount": Decimal("9.99")}]}]
        if refunded else [],
    }


def merge_resource(nested):
    @dlt.resource(name="orders", primary_key=("shop_id", "order_id"),
                  write_disposition={"disposition": "merge", "strategy": "delete-insert"},
                  columns={"updated_at": {"dedup_sort": "desc"}})
    def orders(rows):
        for r in rows:
            yield r if nested else {k: v for k, v in r.items() if k not in ("line_items", "refunds")}
    return orders


def test_merge(nested, caps):
    label = f"delete-insert, {'nested' if nested else 'one table'}, {mode(caps)}"
    D = f"merge_{'nested' if nested else 'flat'}_{'tx' if caps else 'default'}"
    orders = merge_resource(nested)
    O = f"lake.{D}.orders"
    tables = [O] + ([f"lake.{D}.orders__line_items", f"lake.{D}.orders__refunds",
                     f"lake.{D}.orders__refunds__refund_line_items"] if nested else [])
    counts = "select " + ", ".join(f"(select count(*) from {t})" for t in tables) + f", (select sum(total) from {O})"

    def of(i, table):
        return one(f"select count(*) from lake.{D}.{table} c join {O} o on c._dlt_root_id = o._dlt_id"
                   " where o.order_id = ?", f"gid://shopify/Order/{i}")[0]

    def total(i):
        return one(f"select total from {O} where order_id = ?", f"gid://shopify/Order/{i}")[0]

    def orphans():
        return sum(one(f"select count(*) from {t} c where c._dlt_root_id not in (select _dlt_id from {O})")[0]
                   for t in tables[1:])

    p = pipeline(D, caps)
    t = time.time()
    p.run(orders(order(i) for i in range(N)))
    first_load = time.time() - t

    before = one(counts)
    second = [
        order(3, total=Decimal("222.22"), minutes=20),  # newer copy first: dedup must sort, not keep the last
        order(1, lines=1, minutes=10),                    # an edit removed two lines
        order(2, refunded=True, minutes=10),              # a refund was added
        order(5, refunded=False, minutes=10),             # its refund list is now empty
        order(3, total=Decimal("111.11"), minutes=10),    # older copy of order 3 in the same load
        order(N, lines=2, minutes=10),                    # a new order
        *(order(i, minutes=10) for i in range(10, 1010)),  # re-read, unchanged
    ]
    with Watcher(counts) as w:
        t = time.time()
        p.run(orders(second))
        merge_time = time.time() - t
    after = one(counts)
    dupes = one(f"select count(*) - count(distinct (shop_id, order_id)) from {O}")[0]
    ok = after[0] == N + 1 and total(3) == Decimal("222.22") and dupes == 0 and str(after[-1]).endswith(".190000000")
    if nested:
        # order 1 loses 2 lines and the new order adds 2; order 2 gains a refund, order 5 loses one, the new order has one
        ok = ok and after[1:4] == (3 * N, N // 5 + 1, N // 5 + 1) and of(1, "orders__line_items") == 1 \
            and of(2, "orders__refunds__refund_line_items") == 1 and of(5, "orders__refunds__refund_line_items") == 0 \
            and orphans() == 0
    results.append(check(f"{label}: edits, removed lines and refunds, newest duplicate wins, exact decimals",
                         ok, f"{before} -> {after}, duplicates {dupes}"))
    if caps or nested:
        results.append(check(f"{label}: readers see only the before or after state",
                             w.states() <= {before, after} and not w.errors, str(w)))
    else:
        print(f"  observed, {label}: {w}")
    p.run(orders(second))
    results.append(check(f"{label}: repeating the same load changes nothing", one(counts) == after))

    failing = [order(1, lines=4, minutes=30), order(7, total=Decimal("777.77"), minutes=30)]
    before_fail = one(counts)
    with fail_before_insert(D, "orders__line_items" if nested else "orders") as fired, Watcher(counts) as w:
        err = run_failing(p, orders(failing))
    mid = one(counts)
    untouched = bool(fired) and err is not None and mid == before_fail and w.states() <= {before_fail}
    if caps or nested:
        results.append(check(f"{label}: a load that fails midway changes nothing",
                             untouched, f"error={err}, {before_fail} -> {mid}; {w}"))
    else:
        print(f"  observed, {label}, failed midway: {before_fail} -> {mid}; {w}")
    p.load()
    results.append(check(f"{label}: the next load finishes the failed one",
                         not p.has_pending_data and total(7) == Decimal("777.77")
                         and (not nested or (of(1, "orders__line_items") == 4 and orphans() == 0))))
    print(f"  timing, {label}: first load of {N:,} orders {first_load:.1f}s, merge of {len(second):,} {merge_time:.1f}s")


# ---------- full copies: replace ----------

def copy(n, capture):
    @dlt.source
    def sheet():
        @dlt.resource(name="rows", write_disposition="replace")
        def rows():
            yield from ({"row": i, "sku": f"{i:06d}", "qty": i % 7} for i in range(n))

        @dlt.resource(name="captures", write_disposition="replace")
        def captures():
            yield {"capture_id": capture, "row_count": n}

        return rows, captures

    return sheet()


def test_replace(strategy, caps):
    label = f"{strategy}, {mode(caps)}"
    os.environ["DESTINATION__REPLACE_STRATEGY"] = strategy
    D = f"copy_{strategy.replace('-', '_')}_{'tx' if caps else 'default'}"
    counts = f"select (select count(*) from lake.{D}.rows), (select max(row_count) from lake.{D}.captures)"
    p = pipeline(D, caps)
    p.run(copy(COPY, "c1"))
    with Watcher(counts) as w:
        p.run(copy(COPY // 2, "c2"))
    rows_ok = {s[0] for s in w.states()} <= {COPY, COPY // 2} and not w.errors
    pairs_ok = w.states() <= {(COPY, COPY), (COPY // 2, COPY // 2)}
    if strategy == "insert-from-staging" and caps:
        results.append(check(f"{label}: readers never see a table empty or partly replaced", rows_ok, str(w)))
        print(f"  observed, {label}: rows and captures always from the same copy: {pairs_ok}")
    else:
        print(f"  observed, {label}: {w}")

    if strategy == "truncate-and-insert":  # loads straight into the table; no follow-up SQL to fail
        return
    before = one(counts)
    with fail_before_insert(D, "rows") as fired:
        err = run_failing(p, copy(COPY // 4, "c3"))
    mid = one(counts)
    if strategy == "insert-from-staging" and caps:
        results.append(check(f"{label}: a load that fails midway leaves the rows table as it was",
                             bool(fired) and err is not None and mid[0] == before[0],
                             f"error={err}, (rows, capture) {before} -> {mid}"))
    else:
        print(f"  observed, {label}, failed midway: (rows, capture) {before} -> {mid}")
    p.load()
    results.append(check(f"{label}: the next load finishes the failed copy",
                         one(counts) == (COPY // 4, COPY // 4) and not p.has_pending_data, f"{one(counts)}"))
    if strategy == "insert-from-staging" and caps:
        p.run(copy(0, "c4"))
        print(f"  observed, {label}, a read that comes back empty: (rows, capture) {one(counts)}")


def test_staging_left(truncate):
    """dlt keeps a merge's staging rows after a successful load unless truncate_staging_dataset is on."""
    os.environ["LOAD__TRUNCATE_STAGING_DATASET"] = str(truncate).lower()
    D = f"staging_{'truncated' if truncate else 'default'}"
    p = pipeline(D, TX)
    orders = merge_resource(True)
    p.run(orders(order(i) for i in range(100)))
    p.run(orders(order(i, minutes=1) for i in range(10)))
    left = one(f"select count(*) from lake.{D}_staging.orders")[0]
    loaded = one(f"select count(*) from lake.{D}.orders")[0]
    if truncate:
        results.append(check("truncate_staging_dataset: no staging rows are left after a successful load",
                             left == 0 and loaded == 100, f"{left} staging rows, {loaded} orders"))
    else:
        print(f"  observed, dlt defaults: {left} rows of the last load stay in {D}_staging.orders")
    del os.environ["LOAD__TRUNCATE_STAGING_DATASET"]


for nested in (True, False):
    for caps in ({}, TX):
        test_merge(nested, caps)
for truncate in (False, True):
    test_staging_left(truncate)
for strategy in ("truncate-and-insert", "insert-from-staging"):
    for caps in ({}, TX):
        test_replace(strategy, caps)

print(f"\n{sum(results)}/{len(results)} merge and replace checks passed")
sys.exit(0 if all(results) else 1)
