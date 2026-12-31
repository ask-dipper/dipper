# Memory measurement

Measures the memory of the whole Dipper Connectors stack on made-up data: every
service, and every container Dagster starts for a load, build or check. It never
runs by itself and no check waits for it. From any branch:

```sh
gh workflow run connectors-memory.yml --ref "$(git branch --show-current)"
```

Three free GitHub runners each take about 25 minutes, and the run's summary page
shows the tables. Add `-f growth=60` to look for leaks: it repeats small runs
for an hour, and a shorter time says nothing about a leak. Run it on `main` too, and compare the two summaries.

| Measure | Meaning, in MB of anonymous memory |
| --- | --- |
| `idle` | the mean before any work |
| `peak` | the most at any time |
| `after_load` | the mean once all work is done |
| `growth` | MB an hour over the last half of the growth hour |

File cache has columns of its own, since the kernel drops it when it needs room.

## When to add a scenario

Every container is sampled, so a new service shows up without an entry.
Add an entry to [`scenarios.py`](scenarios.py) for work whose memory
grows with its data in a new way: a new kind of run, a new engine, or a load that
holds rows itself instead of passing pages to dlt.

No entry is needed for an ordinary connector, which `load` and `pipe` stand for,
or for an ordinary toolkit model, which `build` covers when its source loads here.

`scripts/test_memory_scenarios.py` fails when `contract.json` gains a dbt or drop
job that `scenarios.py` neither runs nor excuses.

## Reading the numbers

Measured on 10 runners in December 2026, the same code varied by 0.8% in idle
memory and up to 7% in a load's peak. A build of 100,000 orders varied by
up to 20% either way. Read a smaller change than that as noise. Run times
differ by up to half between runners, so compare them only within one runner.

Swap is off, as on many servers, so a run over its limit is killed and shows
under `kills`. Any other failed run fails the job, except in `build_1000k`, which is
sized to show whether a build past its memory limit spills to disk or dies.
