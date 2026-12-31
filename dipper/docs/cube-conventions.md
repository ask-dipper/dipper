# Cube conventions

Dipper reads data only through [Cube](https://cube.dev). It does not query the warehouse or read dbt models. Clients own their marts and Cube models; [Dipper Connectors](../../connectors/README.md) publishes the staging relations and source coverage they consume.

This page says what Dipper asks of a Cube model, for the person who writes one. A plain Cube model already works: people can ask questions and build apps on it. Each convention below adds something, and the page says what is missing without it.

Acme, the made-up client in [`fixtures/client`](../fixtures/client), is the worked example. Run `pnpm acme` to seed a local DuckLake from the [fixture generator](../fixtures/client/generator) and build the dbt marts. The generator writes the published staging shapes and `pipelines.coverage` directly. It needs no raw tables, Shopify credentials, or running Dipper Connectors or Dagster instance.

| Convention | What it gives | Without it |
|---|---|---|
| [Connection](#connection) | Dipper can query Cube as each person | Dipper doesn't start |
| [Metadata](#metadata) | Clear names, good and bad colors, Home tiles, better answers | Names and descriptions as Cube reports them, and neutral colors |
| [Coverage cube](#coverage) | Results with published evidence say how fresh their data is | Dipper shows no freshness |
| [Personal-data flag](#personal-data) | Customer details show only to people with the `pii` scope | Only the pattern-based mask for AI models applies |
| [Access by group](#access) | Each group sees only its measures and dimensions | Everyone sees every member |

## Connection

Dipper calls Cube's REST API and signs each request with Cube's API secret. The request carries the person's groups in its security context, and the client's time zone.

- **Address and secret.** Set `DIPPER_CUBE_URL` and `DIPPER_CUBE_SECRET` for the stack.
- **Groups.** The Cube configuration must read the groups from the security context:

  ```js
  // cube.js
  module.exports = {
    contextToGroups: ({ securityContext }) => securityContext.groups ?? [],
  };
  ```

- **Reload when the model changes.** Cube compiles the model once and keeps it. Dipper adds metrics to the model's files while Cube runs ([below](#metrics-added-from-dipper)), so the configuration must tell Cube when a file changed. Cube calls `schemaVersion` on each request and compiles again when its answer differs. Cube must read the folder Dipper writes: the `model/` of the client repo, not a copy of it.
- **Drafts.** Before Dipper adds a metric, Cube runs it from a draft, so a metric that doesn't compile never reaches the model everyone queries. Dipper writes the changed cube file into a folder named by an id, inside the `cube-drafts` folder of its data folder, and signs its request with that id as `draft` in the security context. The stack mounts `cube-drafts` at `/cube/conf/drafts`, read-only. For a request that names a draft, the configuration must give Cube the model's files with the draft's laid over them (`repositoryFactory`), compile it apart from the live model (`contextToAppId`), and count the draft's files in `schemaVersion`. A draft someone saved is named for what it holds and stays for an hour after its last use, so a publish can reuse the model Cube compiled for the preview. The stack uses one worker to transpile model files and keeps up to eight compiled models, including drafts and the live model. The Linux allocator uses at most two arenas and returns free memory sooner after compilation. Cube compiles an evicted model again on its next use. One Cube runs once has a random id and is removed right after. A look at the warehouse, such as `warehouse.query`, reads nothing of the model, so its id starts with `standalone-` and Cube gets the draft's files alone. Compiling the whole model for each look would take a second or more.

  Dipper ships all three, with the reload, as one file, [`stack/cube/dipper.js`](../stack/cube/dipper.js), which the stack mounts at `/stack/cube/dipper.js`. Spread it into the exported settings, with the folder Cube reads the model from:

  ```js
  // cube.js
  const dipper = require("/stack/cube/dipper.js");

  module.exports = {
    contextToGroups: ({ securityContext }) => securityContext.groups ?? [],
    ...dipper({ model: "/cube/conf/model" }),
  };
  ```

  A client that already sets `contextToAppId`, `schemaVersion`, or `repositoryFactory` for its own reasons must combine the two by hand. A missing draft must fail rather than serve the live model.

- **Times in UTC.** Keep timestamps in UTC in the tables Cube reads. Dipper passes the client's time zone with each query, and Cube groups rows into the client's local days.
- **Dates are days, not instants.** Cube reads a date column with no time, such as a calendar day in a daily mart, as midnight UTC. In a time zone behind UTC that is the evening before, so every row lands on the day before. A time dimension on a date column reads the instant the day began in the client's time zone instead, as Dipper writes it when it adds one:

  ```yaml
  - name: calendar_date
    sql: timezone('America/Los_Angeles', calendar_date::TIMESTAMP)
    type: time
  ```

  On Snowflake, where Cube's session runs in UTC, the day's start goes back to UTC with no zone: `CONVERT_TIMEZONE('America/Los_Angeles', 'UTC', calendar_date::TIMESTAMP_NTZ)`. Dipper writes Snowflake's form when Cube's `CUBEJS_DB_TYPE` in the client's `.env` is `snowflake`, and DuckDB's otherwise.

  Dipper knows a column is a date from `data_type: date` in the dbt project's YAML, and `dipper validate` warns about a time dimension that reads such a column as it is.

## Metadata

Dipper reads each member's `title`, `description`, and `format` as Cube reports them, and a few keys in `meta`. Every key is optional. A key with a typo is skipped, not refused. Developers can also change a metric's `title`, `description`, `meta.aliases`, and `meta.icon` from the Metrics page, which rewrites those parts of the file and commits.

```yaml
# model/cubes/sales.yml (excerpt)
cubes:
  - name: sales
    sql_table: marts.fct_sales
    meta: { sources: [shopify_orders], date: happened_at }
    measures:
      - name: net_revenue
        title: Net revenue
        description: Net sales plus shipping, before tax.
        sql: net_revenue
        type: sum
        format: currency
        meta:
          icon: circle-dollar-sign
          aliases: [revenue, total sales]
          better: higher
          agent_note: Use net_sales when someone asks for sales without shipping.
```

On a measure or dimension:

| Key | What it is | Where it shows |
|---|---|---|
| `title` | The name people see. Unique across metrics | Everywhere |
| `description` | What it means, in a sentence or two | Hover cards, the Metrics page, search |
| `meta.aliases` | Other words people use for it | Search, and matching a question's words to a metric |
| `meta.better` | `higher` or `lower` | Good and bad colors on changes |
| `meta.negative` | `true` on a measure stored as a negative amount, such as discounts or returns | The agent's numbers said without their sign, as in "we gave away $4,285", keep their source |
| `meta.icon` | A [Lucide](https://lucide.dev) icon name | The Metrics page, search, hover cards |
| `meta.agent_note` | When to use this member and when to use a close one instead. Only the agent reads it | The agent's answers |
| `meta.nuance` | One line a cube adds under a shared dimension's definition | Hover cards, the Metrics page |
| `meta.target_for` | The metric this measure is a target for, such as `sales.net_revenue` | Targets on the Metrics page |
| `meta.unlisted` | `true` on a supporting or app-only metric | Hidden by default from the Metrics page, search, Home picker, and `discover` (still queryable by apps and queries, and shown on request) |
| `meta.copy_of` | The metric this measure holds the same number as, such as `sales.net_revenue`, on a summary cube's restated measure. Set `meta.unlisted` with it | "Copy of" on the Metrics page, and `copies` on the metric in `discover` |
| `meta.made_in_dipper` | `true` on a metric, a segment, or a dimension a person added from Dipper. Don't set it by hand | Telling what was added from Dipper from what was written by hand. Either can be changed from Dipper, and removed while nothing uses it |

On a cube:

| Key | What it is | Without it |
|---|---|---|
| `meta.date` | The time dimension the cube's metrics are counted by | Its metrics have no tile on Home, and the cube has no join to the [calendar cube](#calendar) |
| `meta.icon` | A [Lucide](https://lucide.dev) icon name, which `cube.change` and the Data page also set | The cube shows a box on the Data page |
| `meta.sources` | The sources the cube reads, as named in the [coverage cube](#coverage) | Results that read the cube show no freshness |
| `meta.coverage` | The coverage cube to read, when it isn't `coverage` | The cube named `coverage` is used |
| `meta.report_coverage` | `true` only on a coverage cube that records the inputs of a successful report build | The cube can describe sources but cannot date a report |
| `meta.mart` | On a cube with `sql` written by hand, the dbt mart whose YAML describes the columns that SQL returns. `cube.change` with `mart` sets it | Dipper knows only the columns recorded in `meta.source_columns` |
| `meta.source_columns` | What a person recorded of the cube's columns with `cube.review`: personal data, type, unique, and the cube column each points at | A new metric, segment, dimension, or geography join that reads a column dbt doesn't describe is refused |

Good habits that need no key:

- **One measure per meaning.** "Net revenue, online store only" is net revenue with a filter, not a second measure.
- **Shared dimension names.** A dimension's name should mean the same thing in every cube that has it, so one filter can apply across apps.
- **Segments for named filters.** A filter people ask for by name, such as returning customers, is a Cube segment.
- **Hashed keys.** A cube with one row per customer exposes a hashed key, not the source's customer ID. Functions that group customers take any cube, with or without a key.

## Metrics added from Dipper

Developers and the support account can add a metric or a segment to a cube from Dipper ([metrics](../concept/metrics.md#adding-a-metric)). For that to work on a cube:

- **Write the cube in YAML,** in a file under `model/cubes/`. Dipper can't add to a cube written in JavaScript.
- **Write `measures` and `segments` as block lists,** one to a `- name:` item. Dipper adds the new one after the last and leaves every other line as it was. A cube with no `segments` yet gets the list after its last key.
- **Keep the access policy to groups and `member_level`.** When a new metric isn't for everyone the policy shows the cube to, Dipper rewrites the cube's `access_policy`, and it can only rewrite entries that hold a `group` and a `member_level` with `includes` and `excludes`. A policy with row filters or conditions is left alone, and the metric is refused.
- **Flag personal columns.** A new metric can't read a column that a member with `meta: { pii: true }` reads. A personal column no member reads needs its flag in dbt or in a review.
- **Say what each column holds.** A new metric, segment, or dimension reads only columns dbt describes or a person reviewed with `cube.review`. The review keeps them in the cube's `meta`, and works for a cube with `sql` of its own or without dbt:

  ```yaml
  meta:
    source_columns:
      - { name: shipping_zip, pii: true }
      - { name: invoice_id, pii: false, unique: true, relates_to: { cube: invoices, column: invoice_id } }
  ```

- **Reload and drafts.** Publish asks Cube to run the new metric from a draft before it writes the file, and Cube must load the changed file at once after ([connection](#connection)).

## Cubes added from Dipper

The same people can add a cube on a dbt mart from Dipper ([metrics](../concept/metrics.md#adding-a-cube)). Dipper writes the cube to a new file, `model/cubes/<name>.yml`, and never changes a cube that is there. For that to work:

- **Describe the mart in dbt.** Dipper reads the dbt project in `transform/`, and a cube reads only columns the mart's YAML lists. A column with no entry can't be a dimension or part of a metric.
- **Test the key.** Give the mart's key the `unique` and `not_null` tests, so Dipper knows it. A key without them is counted by Cube before the cube is published, which reads the whole mart. A mart with no one column that tells its rows apart needs no key added in dbt: Dipper can join several columns that are different together, such as a day and a market, into a hidden key, and counts that joined key the same way.
- **Flag personal columns in dbt,** with `meta: { pii: true }` on the column, or `config: { meta: { pii: true } }`. Dipper flags a dimension over one, and no metric made in Dipper reads it.
- **Name marts' tables one way.** Dipper names the new cube's table after what the model's other cubes put before a mart's name, such as `lake.marts.`. Where cubes disagree, whoever adds the cube has to name the table.
- **Keep access policies to groups and `member_level`** on every cube that reads the mart. Dipper never shows a group a column here that another cube on the mart hides from it, and it can only tell from policies of that form. A cube that reads the mart with `extends`, or a policy line with no group, stops a cube from being added on that mart.
- **Reload and drafts,** as for a metric: Cube must lay a draft's new file over the model, and load a new file at once after ([connection](#connection)).

## Joins added from Dipper

Dipper adds many-to-one and one-to-one joins between cubes. A single pair of columns can come from dbt's `relationships` test, or from `relates_to` recorded with `cube.review`. A one-to-one join needs the cube's own column tested as unique in dbt, or recorded with `unique: true`, which Cube counts again. For a composite key, name each pair explicitly:

```sh
dipper cube.join.preview '{"cube":"shipments","to":"shipping_services","columns":[{"column":"region_code","to_column":"region_code"},{"column":"service_code","to_column":"service_code"}]}'
```

Every pair must match, and the two columns in a pair must have the same warehouse type. If they differ, make their types match in dbt before joining. Name each column once on each side. Dipper writes these names without quotes, so `region` and `REGION` refer to the same column.

For a composite key, Dipper uses a dbt `unique_combination` test on the joined columns when each also has a `not_null` test. Otherwise Cube counts the rows and the distinct complete keys. A difference means a key repeats or has a missing part, so the join is refused. Cube then tries a query across the proposed join. Use the same input with `cube.join.add` to save it. If a shipment has no matching service, its metrics show under an empty service rather than dropping the shipment. Write custom join SQL or other join types in the client repo. Dipper manages each dated cube's join to the [calendar cube](#calendar) itself.

For a US metropolitan CBSA code, use `to: geo` and `to_column: metro_code`. If neither the cube nor its file exists, `cube.join.preview` checks the [US metro cube](#us-metros) in a private draft, and `cube.join.add` installs it in the same commit as the join. Neither replaces an existing cube or file.

## Lookups added from Dipper

A cube can read more than one dbt mart. A lookup LEFT JOINs another mart to the cube's own, many-to-one, so its columns are the cube's too, such as product fields on order lines. Give `lookups` to `cube.draft` for a new cube, or to `cube.change` for one the model has. A `cube.change` with `lookups` replaces them in full, and `[]` takes them off.

```sh
dipper cube.change '{"cube":"order_lines","lookups":[{"mart":"dim_products","on":[{"column":"sku","to_column":"sku"}],"columns":[{"column":"category","as":"product_category"}]}]}'
```

Dipper then writes the cube with `sql` in place of `sql_table`, and says in `meta` what that SQL reads, so it reads the cube back without parsing SQL:

```yaml
cubes:
  - name: order_lines
    sql: |-
      SELECT base.*, dim_products.category AS product_category
      FROM lake.marts.fct_order_lines AS base
      LEFT JOIN lake.marts.dim_products AS dim_products
        ON base.sku = dim_products.sku
    meta:
      mart: fct_order_lines
      table: lake.marts.fct_order_lines
      lookups:
        - mart: dim_products
          table: lake.marts.dim_products
          on: [{ column: sku, to_column: sku }]
          columns: [{ column: category, as: product_category }]
```

- `base.*` keeps the mart's columns under their own names, so members written for `sql_table` still run. A lookup column is read by its `as` name, or by its own name when there is no `as`.
- Each table is named the way the model's other cubes name theirs, as for `sql_table`. Tables, aliases, and columns are written without quotes, so DuckDB and Snowflake resolve them as they do the other cubes' `sql_table`. The alias of each lookup is its mart's name, or its `alias`.
- `alias` looks up one mart more than once, such as `dim_addresses` as `billing_address` and as `shipping_address`, or the cube's own mart, such as each employee's manager. Each alias is used once, and never `base`. Give the columns `as` names so they don't clash.
- A pair's `from` chains a lookup off an earlier one, by its alias, such as a product's brand through the product: `ON product.brand_id = dim_brands.brand_id`. Left out, the pair's `column` is the base mart's.
- `columns` left out takes every column the lookup's YAML describes but its join columns. A name the mart or another lookup already has is refused until it gets an `as`.
- The pairs must pick at most one lookup row: a single column dbt tests `unique` and `not_null`, or else Cube counts rows and distinct keys from a draft before publish, and a repeat is refused. A key of several columns is tested when a model-level `unique_combination` names them and each is `not_null`. Each pair has the same type where dbt gives both, reading spellings of one type alike, such as `varchar` and `text`, or `int` and `integer`.
- A lookup column dbt flags `pii`, or that another cube on the lookup mart flags, stays flagged, and no group sees one that another cube on that mart hides from it.
- Taking a lookup column away is refused while a dimension, metric, or segment reads it.
- Edit this SQL only through `cube.change`. Hand-written `sql` without this `meta` is the client's own, and Dipper doesn't change what it reads.

Use a lookup for another model's fields on one cube. Use a join when the other model is its own cube, with metrics people query on their own.

## Views added from Dipper

Developers and the support account can create or update a native Cube view from chat or the CLI. Put the fact cube first, then list any joined dimensions along their existing many-to-one paths:

```sh
dipper cube.view.draft '{"name":"sales_analysis","title":"Sales analysis","description":"Revenue by product type.","groups":["everyone"],"paths":[{"path":"sales","fields":[{"name":"net_revenue","alias":"revenue"}]},{"path":"sales.products","fields":[{"name":"product_type"}]}]}'
dipper draft.preview '{"kind":"cube.view","name":"sales_analysis"}'
dipper draft.publish '{"kind":"cube.view","name":"sales_analysis","version":1}'
```

Use the version returned by preview. Publishing writes `model/views/<name>.yml`. Each named group must already have access to every selected field. The view keeps its own access policy, and Dipper blocks source changes that would make that policy too broad or break a join path. Run `dipper validate` before deploying changes made directly in the client repo.

To update the view, draft the full definition under the same name. If something uses a field, you cannot remove it or change it between a measure and a dimension until you remove those uses. Use `cube.view.remove` only after taking the view out of any apps, alerts, or other places that use it. The source cubes stay in place.

A view written by hand, or a change `cube.view.draft` can't make, is changed as text. `cube.view.get` returns the view's file, and `cube.view.edit` replaces text in it as a draft:

```sh
dipper cube.view.get '{"name":"sales_overview"}'
dipper cube.view.edit '{"view":"sales_overview","edits":[{"old":"title: Sales overview","new":"title: Sales at a glance"}]}'
dipper draft.preview '{"kind":"cube.view.edit","name":"sales_overview"}'
dipper draft.publish '{"kind":"cube.view.edit","name":"sales_overview","version":1}'
```

Cube compiles the file each time, and Dipper says which fields the view gains or loses and which groups would see more or less.

### Several facts in one view

Set `multi_fact` and put the fact cubes first in `paths`, with measures only: two, or as many as `facts` says. Then list their shared dimension cubes by name, not as dotted paths. Every fact must already join each shared dimension directly, many-to-one or one-to-one. For example, with `orders` and `visits` both joined to `days`:

```sh
dipper cube.view.draft '{"name":"conversion","title":"Conversion","description":"Orders and visits by day.","groups":["everyone"],"paths":[{"path":"orders","fields":[{"name":"count","alias":"orders_count"}]},{"path":"visits","fields":[{"name":"count","alias":"visits_count"}]},{"path":"days","fields":[{"name":"day"}]}],"multi_fact":{"measures":[{"name":"conversion_rate","description":"Orders divided by visits in the requested period.","sql":"1.0 * COALESCE({orders_count}, 0) / NULLIF({visits_count}, 0)","format":"percent"}]}}'
dipper draft.preview '{"kind":"cube.view","name":"conversion"}'
dipper draft.publish '{"kind":"cube.view","name":"conversion","version":1}'
```

Two cubes counted by day need no shared dimension of their own: every cube with a date joins the [calendar cube](#calendar), so list `calendar` as the shared dimension, with its `day` field as the date. Net revenue over ad spend by day is `sales` and `paid_ads` as the facts and `calendar` after them.

Use `multi_fact: {}` to show the facts side by side with nothing calculated. A calculated measure names the selected measures in braces by their names in the view, including any aliases. When a query uses both facts, group or filter by their shared dimensions. A filter that applies to only one fact belongs in its measure definition. See [multi-fact views](../concept/metrics.md#multi-fact-views) for the calculation and access rules.

## Reference versions

Dipper stamps new calendar and geography definitions with `meta.reference.id` and a numeric `version`. The version identifies the definition, not the Dipper release. Geography also records the Census data year as `vintage`. The ZIP and city lookup lives on the fact cube, so its version is separate, in `meta.us_match.version`. Existing files stay as they are. A tag is not proof that a client has kept the original SQL.

## US states and counties

`geo_states` has one row for each state and DC. `geo_counties` has 3,144 counties and equivalents, including independent cities and Connecticut planning regions. Both use the Census Bureau's Vintage 2024 population series and [matching boundary keys](../scripts/us_areas.py). Keep codes as text, including leading zeros. Use `population_2020` or `population_2024` as a dimension at the selected level, never summed over orders.

For an existing US-only code, preview a many-to-one join with `cube.join.preview`: use `to: geo_states` and `to_column: state_code` for a two-letter abbreviation, or `to: geo_counties` and `to_column: county_code` for five-digit county FIPS. The first `cube.join.add` installs a missing reference alongside the join. Existing client files are not replaced. Don't use ZIP or metro codes for either key. A metro can cross states, and some counties lie outside every metro.

Maps need a geographic code and a numeric column, not a metro or population dataset.
For example, group `sales.net_revenue` by `geo_states.state_code` and bind
`geography: geo_states.state_code` and `value: sales.net_revenue`. For a compatible
text column on another cube, also set `level` to `state`, `county`, `metro` or `city`.
Use a derived dataset for revenue shares and define the denominator before filtering:
all revenue and revenue with a matched state are different totals.

Preview with just the source cube and geography target to suggest fields by name.
Dipper never adds a suggested join until the caller supplies explicit fields. For custom
names, pass source columns or simple dimensions as `us_location` fields. Names, abbreviations
and two-digit FIPS work for states. A state alone or county FIPS without a country column
requires a US-only source. Review coverage and confirm the address role, not just the spelling.
Without a count measure, the preview counts rows in its draft only.

`geo_cities.city_code` is a seven-digit Census place FIPS, not a postal area or CBSA.
The [place generator](../scripts/us_places.py) uses 2024 Gazetteer names and public internal
points for 32,041 places. Match city and state with country, or use a place code. Repeated
normalized names within a state have no name join key. Markers never represent customer points.

State and nationwide county maps work independently. A state map can optionally add
`counties` for drill-down. A map can also switch from metros to states and then to counties.
Keep the original `dataset`, `geography` (legacy `metro`), `value` and optional `population` bindings. Add:

```yaml
states: { dataset: states, code: geo_states.state_code, population: geo_states.population_2024 }
counties: { dataset: counties, code: geo_counties.county_code, population: geo_counties.population_2024 }
```

Each dataset groups the same measures over the same period by its own code and population,
without a time bucket or top-N limit. Omit population at every level for raw measures only.
Do not roll up metros or drop rural orders. County comparisons use only mapped counties in
the selected state. For an example, see [Market reach](../fixtures/client/apps/market-reach/app.yaml).

For a shared postal lookup, an unambiguous state still counts when the city is unknown
or missing. A ZIP that contradicts it remains a conflict. A ZIP spanning states can be
narrowed by the state without assigning a county or metro.

Snowflake [recommends limiting statements to 1 MB after compression](https://docs.snowflake.com/en/user-guide/query-size-limits).
Large inline place or coordinate queries can exceed this recommendation. Snowflake can
execute them but may truncate the stored text, preventing retries from query history.

### When location matching runs

Dipper's Cube configuration compiles a generated US lookup as a private many-to-one
relationship. A total, time series or product breakdown doesn't run the lookup. A query
that uses a matched area or a match status, including a filter, does. Multiple levels
share one lookup. A direct city or state join doesn't need that lookup.

For an explicitly filtered map or coverage query, Dipper requests the original
model so the warehouse can filter the source before matching. Cube caches this
plan separately. Where another route to the same area, an inherited cube or a
view relies on the original join path, Dipper conservatively keeps the inline
model even for totals. That avoids silently switching to another address.

The private side reads the same filtered source, once per distinct tuple of location
fields. Nulls match nulls so rows with missing inputs keep their coverage status.
Neither the private cube nor the raw keys are public members. The client files stay
self-contained: the adapter checks the saved SQL fingerprint, joins and status
dimensions at compile time. An edited lookup or a model used without Dipper's Cube
configuration keeps its original inline SQL.

### Matching private coordinates

For reviewed decimal-degree source columns use, for example,
`{"cube":"orders","to":"geo_counties","us_location":{"latitude":"shipping_latitude","longitude":"shipping_longitude"}}`
with `cube.join.preview`. Give column names, never sample addresses or points. Use named
latitude/lat and longitude/lon/lng/long columns, optionally prefixed, not exposed as members.
A country column is optional. As for postal matching, `US`, `USA`, `United States` and
`United States of America` match. Use coordinates instead of
postal fields. Raw values stay in the warehouse. Do not expose them through model members.

[The generator](../scripts/us_points.py) uses the Census Bureau's full-resolution
[2024 TIGER/Line county polygons](https://www2.census.gov/geo/tiger/TIGER2024/COUNTY/),
not the simplified paths shown on the map. Each non-overlapping strip is checked to lie strictly
inside one county, including around holes. The lookup deliberately leaves gaps: even valid points
near boundaries can be unmatched. It is not a survey, an address verifier or evidence that an
unmatched point is outside the US. Show coverage, including missing, invalid and unmatched
coordinates and, for metros, points outside metros, before adding a join.

## US metros

New clients get `model/cubes/geo.yml`. The `geo` cube uses inline SQL values, so a read-only warehouse needs no new table. Its 387 metropolitan areas in the 50 states and DC match the bundled 2024 US Census boundaries. The public reference is visible to `everyone`.

- Join many-to-one on `metro_code`, the five-digit metropolitan CBSA code as text. Use a non-personal column visible to all groups that can read the source cube. A ZIP code is not a CBSA code.
- Without a CBSA, use `cube.join.preview` with, for example, `{"cube":"orders","to":"geo","us_location":{"country":"shipping_country_code","zip":"shipping_zip","city":"shipping_city","state":"shipping_region_code"}}`. Omit the ZIP or the city/state pair if absent. The location columns must be described in dbt, reviewed with `cube.review`, or, for all but a ZIP or a coordinate, already shown by a dimension. A cube with `sql` of its own works too, while that SQL doesn't end in a semicolon or a comment and holds no braces. It needs a count measure. The ZIP must be a private source column marked `pii: true`, not a member. A city or state marked personal is used by the lookup alone, never joined straight to `geo_cities` or `geo_states`. Supply text to preserve leading zeroes. Five digits, ZIP+4 and nine digits are accepted; never pad a damaged ZIP.
- Show the preview's count measure and coverage before `cube.join.add`. For shared postal or coordinate matching use the same `us_location` fields for `geo`, `geo_states` and `geo_counties`. Preview and add each independently. They share one warehouse query, without a new table. A ZIP can identify a metro but not a county. Each join adds only its own match status dimension (`metro_match`, `state_match` or `county_match`). Removing the last unchanged automatic join restores the original source.
- [Census relationships](https://www.census.gov/geographies/reference-files/time-series/geo/relationship-files.2020.html) approximate ZIPs with same-number 2020 ZCTAs, not the USPS directory. [The generator](../scripts/us_markets.py) uses Census places by state, Connecticut towns and the 2024 metro counties. It keeps all land overlaps including non-metro areas. One recognized key can fill in for a missing or unknown key. Two recognized keys must agree; their intersection must give one answer. No largest-share assignment. City names are Census names, not all postal aliases.
- For coverage, count by `metro_match` without a metro filter. Divide ZIP, ZIP and city, and City and state matches together by all US orders including Outside metro, Unmatched, Ambiguous and Conflicting. Report Missing country and Outside US separately. For the map only, filter `geo.metro_code` with `operator: set`.
- Group by `geo.metro_code` and optionally `geo.metro` (the area name), `geo.population_2020` and `geo.population_2024` (July 1 estimates from Census Vintage 2024). Use population as a dimension, never a sum over orders.
- A map needs one row per metro. Filter to the period without grouping by date. For a population index, 1× means total mapped value divided by total mapped population. A raw metric compares with the arithmetic mean across mapped metros.

## Calendar

Every client's model has a cube named `calendar` with one row per day, 2000-01-01 through 2049-12-31. Cubes that count by day meet on it, and people group by its fields.

```yaml
# model/cubes/calendar.yml (excerpt)
cubes:
  - name: calendar
    title: Calendar
    calendar: true
    sql: |-
      SELECT
        date_key,
        timezone('America/New_York', date_key::TIMESTAMP) AS day,
        dayname(date_key) AS day_of_week,
        ...
      FROM (
        SELECT CAST(d AS DATE) AS date_key
        FROM generate_series(DATE '2000-01-01', DATE '2049-12-31', INTERVAL 1 DAY) AS days(d)
      ) AS calendar_days
    meta: { made_in_dipper: true, reference: { id: calendar, version: 1 } }
    dimensions:
      - name: date_key
        sql: date_key
        type: time
        primary_key: true
        public: false
      - name: day
        title: Date
        sql: day
        type: time
```

```yaml
# model/cubes/sales.yml (excerpt)
    meta:
      date: happened_at
    joins:
      - name: calendar
        sql: CAST(timezone('America/New_York', {CUBE}.happened_at::TIMESTAMPTZ) AS DATE) = {calendar}.date_key
        relationship: many_to_one
```

- **Its fields.** `day`, `day_of_week` (Monday through Sunday), `day_of_week_number` (1 for Monday through 7 for Sunday), `day_of_month`, `day_of_year`, `month_number`, `is_weekend`, `same_date_last_year`, and `same_weekday_last_year`, which is 364 days earlier. `date_key`, the day as a plain date, is its hidden key. It has no access policy, so every group can query it.
- **Dipper writes it.** Its rows come from SQL Cube runs in the warehouse, so it needs nothing from Dipper Connectors or dbt. `pnpm client:new` puts the file in a new client's repo, in DuckDB's SQL or Snowflake's and for the client's time zone. For a model without it, `draft.publish` of a cube and `cube.change` add it in the same commit as the first cube whose date they set. A model that has a cube named `calendar` of its own, or that file, keeps it, and Dipper then writes no joins to it.
- **Dipper writes each join.** A cube joins the calendar on its `meta.date`. `draft.publish` writes the join for a new cube with a date. `cube.change` with `date` writes it, rewrites it for another date, and writes one the cube lacks when given the date the cube already has. `date: null` takes it off, and is refused while a view reads the cube through the calendar. `cube.join.add` and `cube.join.remove` refuse this join.
- **The join names the calendar's raw column,** `{calendar}.date_key`. Written as a member, `{calendar.date_key}`, Cube wraps the key in its own time zone conversion, the join matches nothing, and a view through it returns no rows and no error. Don't write the join by hand.
- **Two forms.** A date that is an instant becomes the client's local day in the join, by the same conversion Cube uses to group by day, as above. On Snowflake that reads `CAST(CONVERT_TIMEZONE('<zone>', {CUBE}.<column>::TIMESTAMP_TZ) AS DATE)`. A date column dbt types as `date` already holds the day and joins with no conversion: `{CUBE}.report_day = {calendar}.date_key`.
- **When Dipper writes no join.** The date's SQL must read one column of the cube's mart: the column alone, `{CUBE}.column`, or the day-start form Dipper writes for a date column ([connection](#connection)). For other SQL Dipper can't tell the day, writes no join, and says so in the command's result. The cube's metrics still count by its date. A cube with no key gets no join either, since Cube compiles no model in which a cube with a join lacks one: give it a key with `cube.change` and `primary_key`, then give its date again. Acme's `visits` cube is one.
- **`dipper validate` warns** about a cube that has a date and no join, or a join that isn't the one Dipper writes for that date and the client's time zone, and names the `cube.change` call that writes it. A model whose cubes were dated before the calendar existed gets its joins this way, one cube at a time.
- **Changing the client's time zone** leaves the calendar cube and the joins written for the old zone. `dipper validate` flags the joins.

### Comparing with last year

Use Dipper's date comparison with the managed calendar. It queries the earlier range separately. Do **not** put `time_shift` on a measure queried through the managed calendar: Cube can return this year's revenue as last year's without an error.

On a `calendar: true` cube, Cube [shifts the calendar's primary key](https://github.com/cube-js/cube/blob/v1.8.15/rust/cube/cubesqlplanner/cubesqlplanner/src/planner/planners/multi_stage/time_shift_state.rs), not the raw warehouse column. With the managed join (`{calendar}.date_key`) and a separate reporting dimension (`calendar.day`), the generated SQL uses the same join and reporting dates for both sums. Moving the measure to the fact or declaring a named shift on the calendar day still returned the current value. [Multi-stage measures use Tesseract](https://github.com/cube-js/cube/blob/v1.8.15/docs-mintlify/docs/data-modeling/measures.mdx#multi-stage-measures), already on by default in the pinned release. [Omitting `time_dimension`](https://github.com/cube-js/cube/blob/v1.8.15/docs-mintlify/reference/data-modeling/measures.mdx#time_dimension) is valid.

For a **custom DuckDB calendar**, the [Acme stack test](../packages/core/src/commands/cube-multi-fact-writes.stack.test.ts) contains the complete model: one fact with sales of 10 and 23 a year apart, one calendar, and one view. There is no second fact. Both calendar time members (`date_key` and `day`) read local midnight as an instant, `timezone('America/New_York', d)`, where `d` is a local midnight timestamp. The fact's local date joins to **the key member**, `"{CUBE}.day = {shift_calendar.date_key}"`. This lets Cube apply the shift and convert the key back to local time. The view can then use:

```yaml
- name: prior
  type: number
  multi_stage: true
  sql: "{CUBE.revenue}"
  time_shift: [{ interval: 1 year, type: prior }]
```

For January 2026 grouped by `shift_view.day` by month, the result is 23 current and 10 prior. To reproduce the silent error, join to `{shift_calendar}.d` instead: the raw column matches the current day even in the shifted sum. The raw-column reproduction returned 23 and 23 on both Cube v1.8.15 and v1.8.37. Changing only the join on Dipper's managed calendar is **not** the fix: its key reads a plain date, not the instant of local midnight.

## Coverage

A result's `asOf` is the time through which its data is known to be complete. Dipper reads the coverage cube first, then the data, without using Cube's cached results for either when reporting a time. On DuckLake a [repeated query](#repeated-queries) can still skip the lake's files. This example is the **source** coverage that Dipper generates for `freshness.list`. A reporting table needs evidence of its own build.

```yaml
# model/cubes/coverage.yml
cubes:
  - name: coverage
    sql_table: pipelines.coverage
    dimensions:
      - name: source
        sql: source
        type: string
        primary_key: true
        public: true
      - name: complete_until
        sql: "strftime(timezone('UTC', complete_until), '%Y-%m-%dT%H:%M:%SZ')"
        type: string
    access_policy:
      - group: dipper
        member_level: { includes: "*" }
```

- **One row per source.** `source` matches the names cubes list in `meta.sources`, such as `shopify_orders`, or `veracore.<connection>` for a source with named connections.
- **`complete_until`** is an ISO instant in UTC, as a string in one format, such as `2026-11-16T14:00:00Z`. Every change before it is in the warehouse. It is not the newest row's time or the time a run finished.
- **Dipper writes it for a client on Dipper Connectors.** `pnpm client:new` puts this file in a new client's repo. For a client with a `client.yaml` and no coverage cube, `draft.publish` of a cube and `cube.change` add it beside the first cube that names its sources. On Snowflake the time reads `to_char(convert_timezone('UTC', complete_until), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`. Write it by hand only for a client without Dipper Connectors, or to read another relation.
- **A relation that isn't there yet is fine.** Dipper Connectors makes `pipelines.coverage` on a source's first publish. Until then Cube can't run the coverage cube, and Dipper shows no freshness and still answers.
- **Only the `dipper` group sees it.** `dipper` is Dipper's own group, which no person has.
- **The oldest wins.** A result that reads several sources takes the oldest time among them. If any cube it reads names no sources, or a source has no row, the result shows no freshness.
- **Other schedules.** Sources that build on another schedule can have their own coverage cube, with the same two dimensions. The cubes that read them name it in `meta.coverage`.

[Dipper Connectors publishes](../../connectors/contract.json) `pipelines.coverage` alongside staging. A raw input can advance while a report waits or fails. Dipper does not use that relation for a result's `asOf`, even when qualified with a database name. A source time does not cover weekly-only tables.

**Reporting tables.** Point `coverage`, or the report's `meta.coverage`, at a relation with those same two dimensions that describes the published tables. Set `meta: { report_coverage: true }` on the **coverage cube**, not the report. An unmarked cube, including one defined with `sql`, cannot date a report. Capture the input cutoffs **before** reading the inputs. Replace the evidence only on successful publication. Do not use build end time, a view over current source times, or a successful schedule. Missing evidence means no claim. For independent schedules use separate coverage cubes. To keep live source times in `freshness.list`, leave the generated `coverage` cube on `pipelines.coverage` and set `meta.coverage` on each report to its publication cube. With no Dipper Connectors, the same two dimensions work.

**A model that waits.** With a [refresh rule](../concept/data-stack.md#refresh-rules) one model of a build can keep its data while the rest go on. Evidence written once for the whole build would then give the waiting table a time it doesn't have. Before you save a rule, write the evidence for each table, only when that table was built, and give every cube its own rows: a table that reads a waiting one takes the older time. Dipper Connectors stops a rule from working while the project has an `on-run-end` hook that reads the run's results, until the hook's SQL holds the comment `{# reads partial builds #}`. It can't see evidence written another way, so check that yourself.

**Cube rollups.** Dipper doesn't support pre-aggregations: `cube.edit` refuses one and `dipper validate` reports it, since the stack runs no Cube Store and every query one covers would fail. For a slow question, build a summary table in dbt and put a cube on it, with `meta.copy_of` on each measure that restates another. A pre-aggregation is a summary built separately from the report's tables. If a Cube of your own serves the evidence or any of the result from one, Dipper returns the rows without an “As of” time. Bypassing Cube's result cache alone cannot prove when that summary read its inputs.

A function's time series cannot use the report's publication time to decide which periods in a summary are complete. If a table with a period uses a summary, Dipper names that table and stops before the function runs. The same rule applies to models without publication evidence. Set `includeIncomplete: true` only to accept possibly unfinished periods. The result then carries a warning and no “As of” time.

[Acme's dbt hooks](../fixtures/client/transform/macros/report_coverage.sql) use one writer and a full serving build. They record per-invocation inputs and replace `lake.main.report_coverage` after all models succeed. Neither hook runs in a scratch namespace. Acme serves the `lake` target's `main` schema with no `DBT_NAMESPACE`; other projects must check their own serving namespace. This is a lower bound, not an atomic swap of all marts. If a build can roll data back, publish its evidence atomically with its tables or omit the times. A build that leaves a model out, as one with a waiting model does, publishes nothing, so Acme's times then stay at its last whole build: old, never too new. A project that keeps a refresh rule for long needs evidence per table. Don't point other projects at Acme's relation.

| Two-input check (UTC) | Result | As of |
| --- | --- | --- |
| Orders through 09:00, refunds through 08:40 | 12 | 08:40 |
| New inputs through 10:00 and 09:50, build delayed then failed before replacing orders | 12 | 08:40 |
| Retry succeeds while another load advances both inputs by an hour | 21 | 09:50 |
| Refund evidence missing | Allowed rows | Unknown |

## Repeated queries

Dashboards ask the same questions again and again, and most tables change a few times a day. What an unchanged question costs depends on the warehouse:

- **DuckLake.** [`stack/cube/lake-results.js`](../stack/cube/lake-results.js) keeps recent results in Cube’s memory. Each driver budgets about 32 MiB for SQL, parameters and rows, skips results estimated over 4 MiB, and clears the cache after ten minutes without a cache hit or insertion. Before reusing a result, Cube asks the lake's catalog what changed since the last one, so a kept answer is never older than the question, and coverage dates it as it would a new one. It follows views to their tables. A query always runs when its answer can change by itself, as with `now()` or `random()`, or when it reads anything outside the lake. Cube reads at most 256 snapshots at once. If that leaves a gap since its last check, or if it sees a change it doesn't know, Cube discards all cached answers. When DuckDB can no longer read the lake, as after a compaction drops a catalog table it remembers, Cube opens DuckDB again and runs the query once more. `dipper.lakeDriver()` turns both on. A `cube.js` that attaches the lake by itself runs every query, and needs a restart after such a failure.
- **Snowflake.** Snowflake keeps results itself, for a day, and [decides when to use them](https://docs.snowflake.com/en/user-guide/querying-persisted-results). Cube's queries qualify, values and all: on a client's warehouse, on 2026-12-25, repeats of a small query took 0.15 to 0.7 seconds where new date ranges took 0.9 to 2.2. So Dipper keeps no copy of its own there. It runs a query again when the SQL calls a function such as `current_timestamp()`, so keep those out of cubes.

A small statement can wake a warehouse that bills by the second. Cube therefore reads its own clock to tell when a cached result is due (`CUBEJS_REFRESH_KEY_LOCAL_TIME`), and the stack stops asking `DIPPER_READY_QUERY` once it has passed. Reading its own clock also keeps Cube from answering with an old result: when it asked the warehouse, the first query after a break got the last result Cube had, of any age, while the time was on its way.

## Personal data

Flag a dimension that holds customer details, such as a name or an email:

```yaml
dimensions:
  - name: customer_email
    sql: email
    type: string
    meta: { pii: true }
```

- **What the flag does.** People with the `pii` scope, and AI models working for them, see the real values. Everyone else sees `[hidden]` in place of each value, on every surface.
- **No filtering or sorting.** People outside `pii` can't filter or sort by a flagged member, since a filter tells whether a value exists and a sort shows its order. They can still group by it, which gives one row per customer without saying who. When their query names no order and Cube's default would sort by a flagged member, Dipper sorts by the groupings they can see instead, or not at all. A default that sorts by a member they can see stays, so a limit still keeps the top rows.
- **The flag lives in the Cube model.** Dipper doesn't read dbt's flags, so a column flagged in dbt needs the flag again on the Cube member.
- **A backstop covers what a flag misses.** For people outside `pii`, Dipper masks any string that looks like an email address or a phone number before a result reaches an AI model.
- **Expose less.** The safest member is one that isn't in the model. Prefer a hashed key or a count to the detail itself.

## Access

People and their groups live in the client's `access.yaml`. Cube's access policies decide which measures and dimensions each group can query, so Cube refuses a member a person can't see.

```yaml
# model/cubes/orders.yml (excerpt)
access_policy:
  - group: everyone
    member_level: { excludes: [cogs, contribution_margin] }
  - group: finance
    member_level: { includes: "*" }
```

- **`everyone`** holds every person who can sign in.
- **Several groups add up.** A person sees every member that any of their groups allows.
- **Views need their own policy.** A Cube view skips the member rules of the cubes it includes.
- **No policy means open.** A cube without an access policy is visible to everyone.
- **Apps follow the model.** An app can't be shared with a group that can't query its members, and an app open to the whole workspace may use only members `everyone` can query.

## Check a model on a second Cube

Run `pnpm test:stack cube-portability.stack.test.ts` from `dipper/` with Docker running.
The [test](../packages/core/src/commands/cube-portability.stack.test.ts) puts the same
[model](../fixtures/portability/model/cubes/shipments.yml) in an Acme draft and a separate
[Cube deployment](../stack/portability.compose.yaml) with its own compiler and cache. Both
read the disposable DuckLake catalog. The test removes both deployments and the fixture.
It needs no client folder or warehouse login.

- **Tables.** [Synthetic reporting tables](../stack/cube-join-fixture.sql) supply
  `lake.marts.join_shipments` (`id`, `region_code`, `amount`) and
  `lake.marts.join_regions` (`id`, unique `region_code`, `region_name`). Keep the
  many-to-one join on region code. The SQL uses equality, sum, count, `lower` and
  `||` for a made-up email address.
- **Connection.** Both use the Cube version pinned in [Compose](../compose.yaml), the DuckDB
  driver with the DuckLake extension, a read-only catalog attached as `lake` and
  `America/New_York`. The destination reads only the copied
  model. Its `contextToGroups` reads the signed caller's `groups`. Supply a signing key to
  Cube and the trusted caller on each deployment. Never put it in the model.
- **Expected results.** Everyone can count seven shipments. Filtering to `east` and `west`
  gives finance 47, split into East 34 and West 13 by the joined name. A viewer outside
  finance cannot read the amount. Include the underlying ID in each policy for aggregates.
- **Personal data.** The East contact is `east@example.invalid`. The `pii` policy grants
  that dimension. The test also calls the destination's `/load` with no Dipper metadata
  or masking and changes just one group at a time. Removing `pii` must make Cube refuse
  the contact, even for finance. Removing finance must make it refuse the amount.
  A `meta.pii` flag alone would leave other readers of Cube unprotected.

This checks [portability](../concept/metrics.md#portability) between two deployments on
the same warehouse engine. Repeat the comparison when changing SQL dialects, table names
or identity providers.

## What Dipper would like from the layer below

Dipper reads none of this directly. These habits make the conventions above easy to provide.

- **Marts shaped for questions:** one row per event, such as a sale or an order, with its time in UTC and the dimensions people split by.
- **Descriptions in dbt YAML,** so the Cube member's description can be copied from the column's.
- **Personal data flagged in dbt too,** with `meta: { pii: true }` on the column, so whoever writes the Cube model knows which members to flag.
- **Hashed keys built in the marts,** so the Cube model never needs the raw identifier.
- **A coverage table** with one row per source, if the loader doesn't publish one.
