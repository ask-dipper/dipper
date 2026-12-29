# Postscript exports through Prequel

Choose `postscript_prequel` for Parquet delivered to Google Cloud Storage.
The [Postscript REST connector](postscript.md) is separate; enabling one does
not change the other. Set the [bucket, optional export root and service
account](../credentials/postscript-prequel.md) first. In Dipper ask a developer
to open the source key form and turn on the connector with `source.add`
(`historyStart`: first delivery date, YYYY-MM-DD), then load history.
Standalone, enable `sources.postscript_prequel` with `history_start` and an
optional schedule. The hourly lane allows several deliveries a day. Choose
a slower cadence if a reread would be expensive.

## Delivery windows

A first delivery can include the entire history. The load passes each
checked batch to dlt as an Arrow table, with the same version hashes and
load IDs as for individual rows. Each run has up to 12 hours to finish.
When a delivery is much larger than the rest, load that day on its own.

The loader reads all UTC dates touched by the requested window, not rows
whose update times lie in it. Scheduler partitions can be in the client's
time zone; include any adjoining partition needed to cover the first or
last UTC day. UTC dates before the configured first delivery are skipped,
including when reporting-zone midnight falls on the prior UTC date.
Within the root it lists
`_manifests/<model>/dt=YYYY-MM-DD/*.json`. Each manifest must name the
model, PARQUET format, a zoned ISO end time and a nonempty files list.
Each data_file_key is relative to the bucket, including the root. Use
immutable file names and publish manifests after the data. Each download must match
the listed generation and length and the stored CRC32C checksum returned
by GCS. Missing, ambiguous or mismatched checksums fail the read. These
checks do not validate against an earlier vendor inventory.

A missing closed-day manifest for any selected model fails the read.
A no-row delivery needs a typed empty Parquet file. Today can be read
partially but never closes early. Coverage describes completed days as
listed, not a guarantee against future late files: end_time isn't a daily
seal. Replay the original delivery dates for late additions. Restore missing
files or correct malformed exports before retrying. Files are downloaded
to temporary disk, then read in projected batches of up to 2,048 rows;
allow space for the largest file plus the dlt working set. The reader refuses
projected column chunks totaling over 256 MiB per row group (counting the
larger of compressed and uncompressed size per chunk). Arrow buffers,
including the row group's shared text dictionaries, have the same 256 MiB
limit. Each batch may use up to 16 MiB for its own buffers and the text
it references, counting repeated values every time. Request smaller row
groups or narrower exports if needed. Use plain or dictionary-encoded
strings: prefix compression (DELTA_BYTE_ARRAY) is rejected before decoding. Reusing an immutable part on
different dates is safe; duplicate references within one date are rejected.

## Versions and privacy

Raw `raw_postscript_prequel` tables keep distinct projected versions:
`dim_messages` and `fct_messages` by message_id, `dim_subscribers` by
subscriber_id, and `fct_platform_actions` by platform_action_id, each **plus**
`_updated_at` and a hash of the normalized projected values. IDs must be
nonblank. Timestamps are UTC instants at up to microsecond precision;
unzoned timestamps mean UTC. delivery_day identifies a copy, not a version.
An identical replay may refresh that metadata but cannot replace a different
version. Absence is not a deletion.

Use `stg_postscript_prequel__<model>`, not raw, for the latest row per ID.
The views select the latest update time before excluding ties. Conflicting
versions at the same instant fail a dbt build, even if historical. If the
latest conflicts, no row is published for that ID, not even the older row.
These tables do not establish send eligibility. Never interpret a missing
join, null or ambiguous subscriber as permission to send.

Only declared fields load. Phone, email, tags, message text, media URL,
type name, opt-in source fields and opt-out reason require explicit opt-in
and are marked personal in staging. The hash stays in raw. No payload,
object path or credentials are published.

For migration, start with a fresh source and replay retained deliveries,
then move readers to staging. Do not copy current-only API rows into
versioned tables. Changing the account, projection or root, or correcting
conflicting retained versions, requires a clean rebuild: verify complete
corrected exports first, remove dependencies, turn off the source, remove
its stored data with confirmation, then reconnect and replay history.
Turning off private fields alone does not erase earlier values.
