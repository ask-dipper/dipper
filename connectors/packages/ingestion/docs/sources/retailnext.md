# RetailNext

Enable `retailnext` with a first history day (`history_start`) and the
[RetailNext settings form](../credentials/retailnext.md). Daily is the
default lane: each pass reads stores serially, with a request per store
per business day, and the sensor readings can be revised. Load a short
history range first to check cost and runtime.

`raw_retailnext.traffic` and `stg_retailnext__traffic` have one row per
`store_uuid` and `interval_start`. Start and exclusive end are UTC instants
(UTC timestamps in staging); `business_date` is local to `time_zone`.
Store ID, name and first traffic date describe the store at read time.
Use each count's validity separately: incomplete or imputed means there
was a collection problem. A returned null stays null, not zero.

## Time and coverage

Reporting days select a UTC window. The connector intersects it with
the configured hours in each store’s time zone, including opening and
excluding closing. For example, 09:00 means 09:00 local time at every store.
It keeps completed half hours whose start is in the window, even if the
interval crosses the reporting day boundary. Coverage stops at the earlier
of the requested end and the start of the current unfinished half hour.
The configured time zone sets that cutoff. If the cutoff would include
an unfinished half hour in any store, the read fails rather than reporting
the interval as complete. Each active store must have a valid time zone.
The business day may cross UTC midnight. No overnight hours or holiday exceptions. Avoid
hours spanning a clock change: time groups have no offset, so the read
fails on repeated labels or intervals crossing a transition rather than
guessing. Days before a known first traffic date are skipped.

Only stores visible to the token with a null archive date are read.
Empty or duplicate active listings, failed or partial HTTP results,
failed metrics, missing or duplicate groups, and unequal series fail
the load without advancing coverage. Incomplete validity alone does
not mean the API call failed. Correct access or settings and load the
affected days again. Rereads replace matching keys, not rows outside
the new selection. Archiving a store or narrowing hours won't prune
old data.

## Public API and verification

- [RetailNext API](https://retailnext.atlassian.net/wiki/spaces/PUBLICDOCS/pages/174817482/API):
  HTTPS Basic with access and secret keys. POST `/v2/location` filters
  for stores and requests extra fields. The nested nodes response is
  unpaged. At 10,000 nodes including archived stores, the load refuses
  to assume the list is complete. POST `/v2/datamine` for one store and one
  absolute calendar date through the next midnight, with explicit
  `time_ranges`, `time_zone` and a time grouping of 30 minutes.
- [Getting started, Traffic Data](https://retailnext.atlassian.net/wiki/spaces/PUBLICDOCS/pages/2546630685):
  join `traffic_in` and `traffic_out` by time group start and check finish,
  not array position. This join and the per-metric success checks need
  a custom dlt resource rather than REST list extraction.
- Requests never follow redirects. Throttling, server errors and transient
  transport failures get at most three attempts with exponential backoff,
  not an unbounded server-supplied wait.

Only synthetic fixtures have been tested. Before relying on a subscription,
verify token scope, absolute date interpretation with its calendar, same-day
half-hour boundaries (including 24:00), and whether quiet or faulty sensors
return all intervals with integer or null values and validity. Confirm
optional location fields and rate limits. No live throughput claim.
