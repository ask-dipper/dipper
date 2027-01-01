# Rehearse a busy interval offline

Run from `connectors/` after building the ingestion check image from
this checkout (`scripts/platform local check ingestion`). No account, warehouse
or source settings are needed. The temporary files disappear with the container.

```sh
docker run --rm --network none --cpus 2 --memory 3g \
  -e DESTINATION__DUCKDB__CREDENTIALS__GLOBAL_CONFIG='{"threads":1}' \
  --entrypoint python analytics-ingestion-check:local \
  -m rehearsals.volume --units 100
```

Use `--units 5` for a quick comparison, or add `--workload events`,
`--workload orders` or `--workload keys` to isolate one. The
[runner](https://github.com/ask-dipper/dipper/blob/connectors-v12.0.0/connectors/packages/ingestion/rehearsals/volume.py) doubles the units, not the concurrency.
It runs three pairs per size, reversing the second pair, in fresh processes
with an eight-minute timeout per process. It aborts if a sample exceeds
2 GiB of working files. Check the exit status, not just the number of lines.
Each JSON line includes every step's requests, processed rows and
[phase timings](../README.md#reading-a-load-attempt). A correctness failure
stops the comparison. This is not a CI time limit.

## Workloads and checks

[Fixture generator](../tests/volume.py), seed 451. The transports serve
synthetic data; the connectors and local dlt writes are real. The baseline
flushes conversion profiles at every events page, using the same code and
input as the candidate otherwise. Orders and key listings are controls, not
different algorithms. Windows are UTC with exclusive ends.

- **Events:** 2026-11-10 07:00 to 2026-11-11 07:00. At 1× each of four
  passes processes 100,000 events with a 256-character property, 100
  attributions and 100 profiles. At 2× all three counts double. Each pass
  reads 100 or 200 event pages exactly once; profile requests fall from
  **100 to 1** or **200 to 2**. The conversion on each page links an event,
  an attribution and a profile. The corrected first value is 9.25, not 8.75.
- **Orders:** 2026-10-01 00:00 to 01:00. Each pass processes 10,000 or
  20,000 orders. Every fiftieth has nine lines before correction, the
  others one to three. Every tenth has a refund. The first order changes
  amount and loses one line. At 1× the fixture records 203 order page
  requests and 200 each for lines, extras and refund children. At 2×
  those counts are 403 and 400 each.
- **Keys:** same window as events. Seed 100,000 / 200,000 profiles via
  100 / 200 events pages and 1,000 / 2,000 profile requests. List every
  ID, then return a malformed second page. The failed extraction has two
  requests, no completed row count, and changes neither the list nor
  the profiles. Only a complete repair can remove every seventh ID.
  Repair and replay both list 85,714 / 171,428 keys with 1,000 / 2,000
  requests apiece. Listing is not conversion lookup.

For events and orders compare first load, overlap, correction and a clean
rebuild against the same expected rows. Compare multisets both ways,
including multiplicity, parent and child IDs, quantities, exact values,
refunds and links. The [small regressions](../tests/test_volume.py) also
check that dropping a child or changing one amount fails. Each success
reports the requested end. No direct source call publishes coverage.

## What to expect

The reliable improvement is fewer profile calls, not a promised speedup.
Extracting pages and writing nested orders take most of the time. At 2× the
orders workload comes close to the 3 GiB memory limit; the fixture and
equality checks themselves grow with row count. Do not extrapolate to a bigger
worker count, provider throughput, a serving warehouse or billing.

## Process interruption

Run `pytest -n 0 --log-cli-level=INFO tests/test_load_interruptions.py`
in the check image. A child exits at a package boundary, not on a timer.
One local run recorded these job payloads (files / bytes). Counts exclude
metadata. Byte sizes vary with generated IDs.

| Stop | Before reopening | Committed rows before recovery | After reopening |
| --- | --- | --- | --- |
| Before extract publication, twice | 2 / 231 each time | Seed only | No payload; seed only |
| During the final extract schema save | 2 / 231 | Seed only | No payload; seed only |
| Before normalized package publication | 2 / 231 extracted and 3 / 596 new | Seed only | No payload; A committed |
| After normalized publication, before removing the extract | 2 / 231 extracted and 3 / 599 normalized | Seed only | No payload; A committed |
| During extract deletion, then again during cleanup | 2 / 231 extracted and 3 / 597 normalized at both stops | Seed only | No payload; A committed |
| After commit, before acknowledgement | 4 / 2,396 loaded | Seed and A merged | No payload; A committed |

Separate stops while deleting an empty merge (zero job files) leave the seed
intact and allow the next nonempty window. Stopping during cleanup of
unpublished scratch leaves two job files until the next reopening, then none.
Unverified files and nonempty extracts missing their schema stay on disk.

Coverage stays at the seed cutoff in every case until the caller confirms
A. Replaying A, then overlapping B twice, leaves orders 1, 2 and 3 with
amounts 2.50, 6.50 and 1.20, children a, c and d and replacement snapshot
2 and 3, exactly as in the uninterrupted control.
