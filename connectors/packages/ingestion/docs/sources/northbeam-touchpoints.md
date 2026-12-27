# Northbeam touchpoints

Enable `northbeam_touchpoints` independently of the [ad performance API](northbeam.md).
Set [the bucket, report prefix and service account](../credentials/northbeam-touchpoints.md)
and a `history_start` date. The daily lane suits day-based files; weekly is
also available. Start history with `northbeam_touchpoints_load`. A refresh
overlaps two prior reporting days to pick up late files; reload older corrections.

## File days and coverage

Reporting-day windows read each UTC day they touch, including partial first
and last days but not a midnight end. This may include an adjacent calendar day,
but never a UTC file day before `history_start`. For example, a Tokyo partition
starting January 1 does not need a December 31 report. January 1 is still required
once that UTC day has ended.
The day comes from the basename
`touchpoints-report-YYYY_MM_DD_HH_MM_SS_<integer>-<integer>.csv`, never an
interaction or purchase timestamp. Both integers are opaque. Every matching
object counts, not just the newest. The loader pages the GCS JSON API and
checks each live generation against its listing. It streams one uncompressed
object at a time to temporary disk and checks both byte length and the stored
CRC32C checksum before parsing. A missing, ambiguous or mismatched CRC32C in
`x-goog-hash` fails the read without replacing any rows.

Coverage stops at the last finished UTC day in the window. Today's files are
optional and cannot advance coverage through today. Every finished day needs
at least one file. A gap may mean no export, not zero activity: no empty days
are invented. A report disappearing after listing, a changed version, a bad
listing, a malformed report or an empty or header-only file fails the load.
Restore or correct the export and retry the failed days. Without a manifest,
an omitted sibling or an upstream file cut at a valid row boundary cannot be
detected. Files absent from a later listing are never deleted from storage.

## Rows

`raw_northbeam_touchpoints.touchpoints` keeps the 18 vendor fields as text,
the object name in `_source_file` and ISO UTC read time in `_loaded_at`.
The UTF-8 CSV must have the declared headers exactly once, in any order,
and the same field count on every row. Physical lines over 1 Mi characters
or fields above Python's CSV parser limit fail. The staging view
`stg_northbeam_touchpoints__touchpoints` exposes the same values, naming the
metadata `source_file` and `loaded_at`. No unique touch key is available.
Rereading one object replaces only its rows, including removed or corrected
touches. Blank order numbers, ties, repeats and all models remain. Neither
layer allocates credit or aggregates touches.
