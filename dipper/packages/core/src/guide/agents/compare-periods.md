---
description: Align dates, incomplete periods and comparison bases.
for: everyone
commands: [calendar.get, function.run]
---

## Choose like periods

Honor explicit dates even if the periods differ. Point out a mismatch rather than
silently changing the request. Use the workspace time zone and week start, not
the device's local date or an assumed Monday. If unsure, check the workspace's
date settings first. Keep the same metric definition, date field,
units, filters and population. For an app, use `dataset.run` with the actual inputs
and read its resolved dates, not a guess based on the chart title.

- For “this week” compare through yesterday with the same weekdays last week.
  If the week starts today there are no complete days yet. Label today as partial.
- For a month to date, align the same elapsed days where possible. Don't silently
  compare a partial month with a whole one. For two complete months of different
  lengths, show requested totals and note the difference in days if it matters.
- Same dates last year, matching weekdays and the same promotion are different
  comparisons. Use `event.list` for the actual event windows. Ask only if the
  choice would materially change the answer and context doesn't resolve it.
- Check the result's asOf and, where needed, `freshness.list`. If a source is behind,
  state the common cutoff and which days are missing. Unknown freshness isn't proof
  of completeness. Don't replace missing observations with zero.

## Run and check

For compatible measures use `query.run` with compareDateRange inside one time
dimension instead of dateRange. Identify the periods by their returned labels,
not row order. Omit granularity for totals. For a trend, align equivalent buckets
and check for gaps or a truncated result before interpreting the last point.

Show current, baseline and the signed difference in the same units. For a positive
baseline, relative change is difference divided by baseline. For zero or a sign
change prefer absolute change, not a misleading percentage. A rate moving from
4% to 5% is up one percentage point, or 25% relative. Use unrounded values.

A difference in totals isn't a statistical test. Use `function.run` with
`builtins.stats.test_difference` for a question about a difference in averages with enough comparable observations, not two totals
treated as samples. Give no verdict on insufficient data. For a simple comparison
stop after the numbers and any material caveat.
