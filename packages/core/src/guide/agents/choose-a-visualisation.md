---
description: Choose a chart or table for the question and check its display.
for: everyone
commands: [answer.show, answer.chart]
---

## Start with the decision

Don't draw a chart for one or two numbers unless asked. Honor a requested format
when it represents the data honestly. If choosing between displays:

- **Change over time:** a line for a continuous trend, bars for separate period
  totals. Keep time in order, distinguish incomplete buckets and don't connect
  missing values as if they were zero.
- **Ranking:** bars from zero, sorted by value. For many long labels or exact
  comparisons use a table. State when a ranking shows only the top entries.
- **Composition:** stack only mutually exclusive parts of one total. Use a
  percentage stack for share, not size. Never stack a subgroup into the whole
  population that already includes it.
- **Relationship:** scatter for paired numeric observations at the same level.
  Don't suggest that one measure caused the other.
- **US markets:** Use a map for one row per metropolitan CBSA code. Check the fact
  joins `geo` first. Group by `geo.metro_code` and, for an index, `geo.population_2024`
  as a dimension. Bind `metro` to the code, `value` to the measure and optionally
  `population` to the population field. 1× is the overall per-resident rate across
  returned metros, not a national average. Use the full result, not a top N. Never
  substitute ZIPs for CBSA codes or sum residents across orders. Add up to two
  numeric fields with `metrics` for comparison and metric switching. The linked
  table adapts to the card width. Set `sidebar: false` for a map alone.
- **Flow:** a Sankey needs observed transitions, ordered stages and a consistent
  counting unit. Filter the population before counting paths. For stage totals
  alone use bars; don't invent movements between stages.

## Choose the right command

For “chart that” in Dipper chat use `answer.chart` for a line or bar from an
existing analysis. Prefer its named result. Otherwise provide the exact previously
calculated values as a typed table. Keep dates, units, grouping and filters.
Use cohorts to distinguish a selected group from the broader population. If the
values are unavailable, say so instead of fetching newer data without asking.

For a new chart or table in chat use `answer.show`. Check the component and dataset
with `command.describe`. Match the bucket size to the question and supported time
granularities. Check the row limit covers the requested period and every series.
For a saved dashboard use `guide.get` with name build-a-dashboard when available.
If the connection doesn't offer chat charts, present the verified figures in the
host's supported format. Don't create an app as a substitute.

## Read it back

Check one plotted value against the source, including whether a fraction should
be shown as a percentage. Verify the axes, units, period labels and series names
that the result lets you check. Keep colors consistent, distinguish comparisons
without relying on color and avoid misleading scales. Name the metric, split,
dates and filters in the accompanying line. Don't claim to have inspected a
rendered chart from rows alone.
