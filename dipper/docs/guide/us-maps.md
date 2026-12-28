---
title: US maps and geography
for: everyone
commands: [answer.show, app.edit, cube.join.preview]
---

# US maps and geography

Dipper maps US states, counties, cities, and metropolitan markets directly from geographic dimensions or compatible codes.

## Choose the geographic grain

Start with the requested measure and geographic grain, not a market index. A map needs `geography` and `value`, one row per area, with no time bucket. Keep sale and refund dates on the sales fact.

- **States:** `geo_states.state_code` (two-letter state codes)
- **Counties:** `geo_counties.county_code` (5-digit FIPS)
- **Cities:** `geo_cities.city_code` (7-digit Census place FIPS; public point markers, not addresses)
- **Metros:** `geo.metro_code` (5-digit CBSA; a city isn't its metro)

Compatible text codes on any cube also work with an explicit `level` (`state`, `county`, `city`, or `metro`). Don't add a join when an existing field already suffices.

## Drill-downs and comparisons

- Use a derived dataset for percentages, per-capita values, and period changes so maps, charts, and tables can reuse them. State the denominator.
- For share of mapped revenue, filter the state code to set, then divide revenue by `nullif(sum(revenue) OVER (), 0)` using the revenue column's SQL name. For share of all revenue, include unmapped revenue in the total before excluding null codes. Never use a top N as the denominator, and report exclusions separately.
- Optional drill-downs: add `counties: {dataset: counties, code: geo_counties.county_code}` to a state map to drill into one state. A metro map may add `states` and then `counties`. Query each grain independently with the same measures and dates; never roll up metros.

## Connecting missing geography

For a new join, developers can preview `cube.join.preview` with `cube` and `to` for a suggested `us_location`. Confirm the address role and coverage before adding with explicit fields.

- Supply reviewed column names or simple dimension names, never raw values. Match a state name, abbreviation, or state FIPS; city needs state and country. Supply country whenever available; omit it for state or county codes only on a verified US-only source.
- Use `county_fips` for county codes, not ZIPs. Use explicit column pairs for existing place or CBSA codes. Never mix billing and shipping addresses or guess among alternatives.
- **Coordinates:** Instead of postal matching, use `us_location` with reviewed private `latitude` and `longitude` source column names in decimal degrees (country optional). Never ask for raw points or expose them as members. Match by county interiors only. Report Coordinates, Missing coordinates, Invalid coordinates, Unmatched, and Outside metro results. Never guess or send points to an external service; without country, don't infer a US denominator.

## US metropolitan markets

Use a map with one row per metropolitan CBSA code. Check whether the fact already joins `geo`. If there is no CBSA, preview `cube.join.preview` with `to: geo` and `us_location` (a US country-code column plus a private ZIP column, a city and state pair, or both). Keep ZIPs marked personal.

Before adding the join, show the count measure, matched share of US orders, and exclusions. For the selected dates, group that same measure by the fact's `metro_match` (`ZIP`, `ZIP and city`, and `City and state` match) and report ambiguous, conflicting, unmatched, and outside-metro orders separately. Exclude missing-country and outside-US orders from the US denominator.

Filter the map to `geo.metro_code` set (not the coverage query). Group by `geo.metro_code` and, for an index, `geo.population_2024` as a dimension. Bind `geography` to the code, `value` to the measure, and optionally `population` to the population field. `1×` is the overall per-resident rate across returned metros, not a national average. Use the full result, not a top N, and never substitute ZIPs for CBSA codes or sum residents across orders. Add up to two numeric fields with `metrics` for comparison and switching, or set `sidebar: false` for a map alone.
