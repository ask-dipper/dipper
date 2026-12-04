"""Load synthetic orders into the lake with dlt. Usage: load.py 1|2"""

import datetime as dt
import random
import sys

import dlt

from lake import dlt_destination

BATCHES = {
    1: (dt.datetime(2024, 11, 1), dt.datetime(2026, 11, 1), 150_000),
    2: (dt.datetime(2026, 11, 1), dt.datetime(2026, 11, 5), 1_000),
}


def orders(batch):
    start, end, n = BATCHES[batch]
    rng = random.Random(batch)
    span = (end - start).total_seconds()
    for i in range(n):
        amount = rng.randint(1_500, 25_000)
        yield {
            "order_id": f"b{batch}-{i}",
            "ordered_at": start + dt.timedelta(seconds=rng.random() * span),
            "channel": rng.choice(["web", "amazon", "retail"]),
            "amount_cents": amount,
            "refund_cents": amount if rng.random() < 0.08 else 0,
        }


if __name__ == "__main__":
    batch = int(sys.argv[1])
    pipeline = dlt.pipeline(
        pipeline_name=f"spike_orders_{batch}",
        destination=dlt_destination(),
        dataset_name="raw",
        pipelines_dir="data/dlt",
    )
    info = pipeline.run(orders(batch), table_name="orders", write_disposition="append")
    print(f"dlt batch {batch}: {info.has_failed_jobs=}")
