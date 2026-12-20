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
- **US geography:** Start with the requested measure and geographic grain, not a
  market index. A map needs just `geography` and `value`, one row per area, no time
  bucket. For example, group `sales.net_revenue` by `geo_states.state_code` and use
  those fields as value and geography. Keep sale and refund dates on the sales fact.
  Use `geo_counties.county_code` for counties nationwide, `geo_cities.city_code` for
  Census places (public point markers, not addresses), or `geo.metro_code` for metros.
  A city isn't its metro. Compatible text codes on any cube work with an explicit
  `level`: state (two letters), county (5-digit FIPS), city (7-digit place FIPS),
  metro (5-digit CBSA). Don't join when the field already suffices.
- **Missing geography:** Check existing relationships. For a new join, preview
  `cube.join.preview` with just `cube` and `to` for a suggested `us_location`.
  Confirm the address role and coverage before adding with explicit fields. For custom
  names supply reviewed column names or simple dimension names, never values. Match a
  state name, abbreviation or state FIPS; city needs state and country. Supply country
  whenever available; omit it for state or county codes only on a verified US-only source.
  Use `county_fips` for county codes, not ZIPs. Use explicit column pairs for existing
  place or CBSA codes. No mixing billing and shipping or guessing among alternatives.
- **Comparisons:** Use a derived dataset for percentages, per-capita values and period
  changes so maps, charts and tables can reuse them. State the denominator. For share
  of mapped revenue, filter the state code to set, then divide revenue by
  `nullif(sum(revenue) OVER (), 0)` using the revenue column's SQL name. For share
  of all revenue, include unmapped revenue in the total before excluding null codes.
  Never use a top N as the denominator. Report exclusions separately.
  Optional: add `counties: {dataset: counties, code: geo_counties.county_code}` to a
  state map to drill into one state. A metro map may add `states` and then `counties`.
  Query each grain independently with the same measures and dates. Never roll up metros.
- **Coordinates:** Instead of postal matching, use `us_location` with reviewed private
  `latitude` and `longitude` source column names in decimal degrees (country optional).
  Never ask for raw points or expose them as members. Match by county interiors only.
  Show Coordinates, Missing coordinates, Invalid coordinates, Unmatched and any
  Outside metro results. Gaps near boundaries are expected. Never guess or send
  points to an external service. Without country, don't infer a US denominator.
- **US markets:** Use a map for one row per metropolitan CBSA code. Check the fact
  joins `geo` first. If there is no CBSA, preview `cube.join.preview` with `to: geo`
  and `us_location`: a US country-code column plus a private ZIP column, a city and
  state pair, or both. Give column names, never address values. ZIPs must
  stay marked personal. Census ZIP areas approximate postal delivery areas. Show the
  count measure, matched share of US orders and exclusions before asking to add the
  join. For the selected dates, group that same measure by the fact's `metro_match`:
  ZIP, ZIP and city, and City and state match; report ambiguous, conflicting, unmatched,
  and outside-metro orders separately. Don't include missing country or outside-US orders
  in the US denominator. Filter the map to `geo.metro_code` set, not the coverage query.
  Group by `geo.metro_code` and, for an index, `geo.population_2024`
  as a dimension. Bind `geography` to the code, `value` to the measure and optionally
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
