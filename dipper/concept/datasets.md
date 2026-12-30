# Datasets and inputs

Apps declare named datasets (Cube queries) and components bind to them. One query feeds many components, and datasets are the unit for caching and freshness. Chat answers produce a dataset plus a visual, and "Add to app" copies both.

## Row limits

- **SQL reads up to 1,000,000 rows.** A derived dataset, `query.run`'s `sql`, and an [alert's check](alerts.md#the-check) each read up to 1,000,000 rows from Cube, paged like `export.dataset`. Past that, Dipper refuses the SQL instead of computing over part of the data. A query of 10,000 rows or fewer is read in one request, in Cube's own order, except that an app dataset with an `order` also sorts rows that tie by its other dimensions, leaving out personal data the person can't see. When a query names no order and Cube would sort it by personal data the person can't see, Dipper sorts it by the groupings they can see instead, or not at all when there are none. A longer one is read again in full, in a fixed order, and reading stops after 2 minutes, or 10 when the person let it go [past a usual limit](commands.md#past-a-usual-limit). The limits below are on what a page or an AI model receives.
- `dataset.run` and `query.run` return at most 10,000 rows. When rows are left out, the result says so, so the page, the CLI, and Claude all know the rows are incomplete.
- A [script](sandbox.md)'s `dipper.query` gets every row instead, up to 200,000. Past that it fails, as it does past 10,000 rows from its `sql`, so a script never calculates over part of the data by accident. A `limit` in the query, or a `LIMIT` in its SQL, asks for only the first rows.
- `export.dataset` returns every row the query produces, up to 1,000,000. It pages through Cube in a fixed order, so no row repeats or goes missing between pages. Past 1,000,000 rows, the download stops and asks the person to narrow the filters or go [past a usual limit](commands.md#past-a-usual-limit). It checks Cube's row count before sending anything, so this failure comes before the download starts. A derived dataset's download, or a notebook step's, is refused past 10,000 rows, since the file couldn't say that rows are missing. One that is SQL can go past that too, and a Python one or a notebook step holds no more. The web app downloads the CSV from `POST /api/downloads/dataset`, which runs `export.dataset` with the same checks and sends each page as it arrives, so the server never holds the whole file. The CLI gets the CSV in the command's reply.
- A `limit` the dataset or query sets is part of the query, so it applies everywhere. The page and `dataset.run` still stop at 10,000 rows.
- With `total: true`, `query.run` also says how many rows the query has in all, so "3,214 products, here are the top 100" needs one call.

## Queries

A dataset and a query can both name **segments**: filters saved in the Cube model under a name ([metrics](metrics.md#segments)), such as `orders.returning_customers`, beside their own filters. Cube's access policies cover them like any other member, and each is of a cube the metrics read or join.

`query.run` takes Cube's REST query format, so the agent, the CLI, and MCP can ask for more than a dataset can:

- **And/or filters** nested up to three levels deep, such as orders from (NY or NJ) and (new customers or orders over $100).
- **Ungrouped rows**: one row per row of the cube's table, such as the 50 largest orders this week, instead of totals. A person sees only the members their groups can see, as in any query. Row-level rules aren't in v1 ([access](access.md)).
- **Sorting by a date at a granularity**, such as `orders.ordered_at.month`, when a query groups one date at two granularities: months in order, then each month's best days first.
- **Compared date ranges**: `compareDateRange` on a time dimension runs the query once per range, such as this month, last month, and the same month last year. Dipper stacks the results into one table with a `compareDateRange` column naming each row's range, and the 10,000-row limit applies to the whole table.
- **SQL over the rows**: `sql` runs one `SELECT` over the query's rows, as the table `result`, for rounding, ranks, running totals, moving averages, shares of a total, and math across metrics. It runs like a [derived dataset](#derived-datasets), in its own locked-down DuckDB, and sees only the rows Cube returned, so the definitions of the metrics stay in Cube. When Cube's rows pass the 1,000,000 rows SQL reads ([row limits](#row-limits)), Dipper refuses the SQL instead of computing over part of the data. A column the SQL leaves under its own name keeps its title and format.

A chat can [chart these saved results](chat.md#answers) without running the query again. This does not make the results app datasets or let a person add the chart to an app.

## Derived datasets

SQL over upstream datasets, run in DuckDB, so every surface computes the same numbers.

- Inputs bind as typed query parameters, never string interpolation.
- Cube member names are flattened to plain columns or explicit aliases before SQL sees them.
- In a simple select from one table, a numeric column renamed with `AS` keeps its source format. So do renamed results of `ROUND`, `ABS`, `MIN`, `MAX`, `SUM`, and `AVG` on that column, including window aggregates. A new name for a ratio or other calculation does not imply a unit. Set its format on the component.
- A derived dataset can only reference datasets declared above it, which keeps the graph acyclic.
- Their calculations are app-local.
- Native DuckDB (`@duckdb/node-api`) runs each derived query in its own in-memory database with no storage keys, `enable_external_access = false`, and `lock_configuration = true`. The SQL can't read files on the server, fetch URLs, or turn those settings back off. It stops after 30 seconds, unless the person let it go [past a usual limit](commands.md#past-a-usual-limit), and returns at most 10,000 rows.

## Function datasets

A dataset can also be the rows of a saved [Python function](functions.md), such as a six-week forecast beside weekly sales. It follows the page's filters and stays up to date like any other.

```yaml
datasets:
  weekly:
    measures: [orders.net_revenue]
    timeDimension: { dimension: orders.ordered_at, granularity: week, dateRange: $range }
  forecast:
    source: function
    function: workspace.forecast
    tables: { data: weekly }
    params: { value: orders.net_revenue, time: orders.ordered_at.week, weeks: $horizon }
```

`tables` gives each table argument a dataset declared above. `params` gives the other arguments, where a whole value may be an input. An input with no value is left out, so the function's own default holds. `table` picks one when the function returns several. `compare: true` works as for SQL.

- **It never queries Cube itself.** Access, filters, and dates keep one path. A function that reads for itself with `dipper.query` or `dipper.call` is refused, and so is one that isn't published. An app's draft may use function drafts its reader can see.
- **It gets rows as `function.run` reads them:** every row up to 200,000, masked the same way, with no added zeros, no unfinished periods, and a refusal for a missing one ([time series](functions.md#time-series)). That holds when SQL sits in between too, though the page's own copy of that SQL keeps its zeros and its unfinished week.
- **Its rows aren't governed,** and so are those of SQL over them. The card has a Custom calculation label in its title bar, which shows while the card is hovered or focused, and always on a touch screen. It opens to `how`, the dataset's own plain sentence on the math, or else the first sentence of the function's docstring, and to the function's warnings. SQL over such rows may give a `how` that covers both. `app.check` warns the agent about a dataset without one. The label is also on AI summaries, `dataset.run`, `app.check`, and in the CSV's file name. A card pinned to Home keeps the label. A Home badge has no room for it, so it may not read one.
- **An app has at most 8,** so what one page starts fits in one person's line. Opening a page with rows and arguments that already ran starts nothing ([a run](functions.md#a-run)).
- **It needs the [code sandbox](sandbox.md).** Without one, the app can't be published.

## Inputs

An input’s default is shared. A required input needs a saved value and cannot be cleared. A locked input uses its saved value, not an override from a link, hub, query or export. Neither setting grants access to data. A conflicting hub binding does not replace a protected input.

For a simple member filter, a rule `{op, args}` replaces the operator and values. Text takes one or more choices for equals/notEquals (several only on a multiple select), or one pattern for startsWith, endsWith, contains or notContains. Numbers take a single value for equals, notEquals, gt, gte, lt or lte, or two increasing bounds for between (inclusive). Both accept set and notSet without values. Save a rule under `rule` instead of `default`. Plain values keep the dataset’s operator. SQL and grouped restrictions retain their original operators.

An optional segment filter is a multiple select with `segments: true` and options naming segments of one cube. Only datasets directly reading that cube may list its reference under `segmentInputs`. All chosen segments must match, in addition to fixed segments. No selection adds no restriction.

Typed, app-level (`date_range`, `select`, `number`), referenced as `$name`.

### Dates

A `date_range` input holds a date filter, written as an object: an operator and what it needs.

```yaml
inputs:
  range:
    type: date_range
    default: { operator: in_last, count: 8, unit: week, completed: true, compare: previous_period }
```

- **Operators.** `in_last`, `not_in_last`, and `in_next` take a `count` and a `unit`, plus `completed: true` for whole periods only. The last 8 completed weeks end with last week, and the last 8 weeks end today. `in_current` and `not_in_current` take a `unit` and cover the period so far, through today, so `in_current` with `month` is month to date. `is` and `is_not` take a `unit` and a list of period start dates. `on`, `before`, `on_or_before`, `after`, and `on_or_after` take a `date`, and `on` covers that one day. `between` takes a `start` and an `end`. `is_null` and `is_not_null` take nothing. Units are `day`, `week`, `month`, `quarter`, and `year`.
- **The control.** The filter shows as a pill with just the rule, such as "Order date: Last 8 completed weeks"; its exact dates and comparison show only while its menu is open. It opens a menu of rules, each with an icon, in five groups: relative to today (`in_last`, `not_in_last`, `in_next`, `in_current`, `not_in_current`), specific periods (`is`, `is_not`), a specific date (`on`, `before`, `on_or_before`, `after`, `on_or_after`), a date range (`between`), and missing dates (`is_null`, `is_not_null`). An "All dates" choice clears the filter. Below the menu are the fields that rule needs: a count and unit with "Completed periods only" (for `in_last`, also "Include today", which replaces it for days), chosen periods as removable chips over a grid of months, quarters, or years or a calendar of weeks, one date on a calendar, or a two-month range calendar. A line under the fields gives the exact dates, or says what is missing, and a "Compare to" choice sets the comparison. Nothing changes until Apply, which stays off while the rule is incomplete, and Cancel restores the old rule. The calendar is react-day-picker. The layout follows Quilt's `DateRangeFilter`.
- **Today** is the date in the client's time zone. Weeks start on the client's `week_start` ([client config](hosting.md#repos)), in ranges, comparisons, and weekly buckets alike. A week that starts on a day other than Monday needs a matching custom week in the Cube model, and `dipper validate` checks for it.
- **Comparisons.** `compare` names the period to compare with: `previous_period`, `same_period_last_year`, or `same_weekdays_last_year`. The app sets the default, and the viewer can switch it or turn it off. Only datasets with `compare: true` fetch the comparison. A derived dataset with `compare: true` runs its SQL once over each period, and every dataset it reads fetches the comparison for it, whether or not that dataset compares when a component reads it directly. A derived dataset without it still compares when a dataset it reads has `compare: true`. Either way all the datasets it reads cover the same period, so its SQL never joins one period with another, and `$range.start` and `$range.end` hold the comparison's dates in the comparison's run.
  - `previous_period` moves a calendar period back by its own length, so this month compares with last month and the last 8 completed weeks with the 8 before them. A period so far compares with the same point in the one before: quarter to date on May 18 compares April 1-May 17 with January 1-February 17. Other ranges compare with the same number of days just before.
  - `same_weekdays_last_year` goes back 364 days, so weekdays and days like Black Friday line up.
  - If the range reaches today, both sides stop at yesterday, since today's data is incomplete. Month to date on November 18 compares November 1-17 with October 1-17. While a comparison is on, every dataset that reads the input stops at yesterday, so the numbers it filters agree. `includeToday: true` beside `compare` keeps today on the current side, and as many days on the other: the last 7 days on November 18 are then November 12-18 against November 5-11. "Include today" sets it.
  - Exclusions, null checks, open ranges, and periods with gaps have no comparison, and the dataset says so instead of guessing.
- Dipper works out the dates itself instead of sending Cube phrases like "last 7 days", so every surface, export, and comparison uses the same days and can show them. SQL datasets read `$range.start` and `$range.end`: the first day, and the day after the last, or null for an open end. A Cube dataset's `timeDimension.dateRange` may also hold a fixed range (a `DateRangeValue` object, a relative phrase such as `"last 12 months"`, or a `[start, end]` tuple) when an app needs no date picker input.
- **Buckets.** A Cube dataset's `granularity` is the size of its time buckets: `minute`, `minute_5`, `minute_10`, `minute_15`, `minute_30`, `hour`, `day`, `week`, `month`, `quarter`, or `year`. No chart or table needs days or longer. A bucket shorter than a day starts on the client's clock, in the client's time zone, and shows with its time, such as "Nov 14, 1:30 PM". Cube has no bucket of 5, 10, 15, or 30 minutes of its own, so a time dimension bucketed by one needs a custom granularity of that name in the Cube model, such as `{ name: minute_30, interval: 30 minutes }`. `dipper validate` checks for it, and a query without it is refused with the line to add.
- **Empty buckets.** Cube leaves out a time bucket that has no rows. `dataset.run` adds every bucket in the range, with 0 for counts and sums and null for other measures, so charts, tables, exports, and comparisons see the same buckets. Buckets shorter than a day stop at the current time, or at Cube's last bucket if that is later, so the rest of today isn't drawn as 0. A dataset that sets `order` or `limit`, or whose rows stop at a row limit, keeps Cube's rows as they are. A count or sum over no rows is 0 in every dataset, such as a total for a period with no orders, where Cube answers null.
