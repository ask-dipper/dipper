# Metrics, dimensions, and terms

Dipper has no separate ontology layer. The Cube model says what each number means, next to how it's calculated. Two small files fill the gaps: shared definitions for dimensions, and business terms that have no data yet. Apps, chat, and the external MCP all read the same definitions, so the same word means the same number everywhere.

[Cube conventions](../docs/cube-conventions.md#metadata) lists every key Dipper reads from a Cube model, for the person who writes one.

## Portability

The client owns the Cube YAML in its repository, not a second copy of the calculations in Dipper. For example, [Acme's orders cube](../fixtures/client/model/cubes/orders.yml) names the table, defines what counts as an order, and describes it for readers. Changing the loader doesn't require rewriting the metric if the table and its meaning stay the same.

The files are text, but their behavior depends on Cube and the data. Moving to another Cube deployment requires the referenced tables, compatible SQL, connection settings, and equivalent access rules and user context. A different warehouse may need different table names and SQL. Do not rely on `meta.pii` alone outside Dipper. The destination must enforce equivalent restrictions, for example by denying access to personal columns in the warehouse for readers without permission. A tool that queries Cube can reuse the calculations; a different semantic engine needs a translation. Dipper's interpretation of metadata such as agent notes, the separate glossary files, and apps don't transfer just by copying the cubes.

## Metrics

A metric is a Cube measure. Its meaning sits beside its calculation.

```yaml
# model/cubes/sales.yml (excerpt)
measures:
  - name: net_revenue
    title: Net revenue
    description: Net sales plus shipping, before tax.
    sql: net_revenue
    type: sum
    meta:
      icon: circle-dollar-sign
      aliases: [revenue, total sales]
      better: higher
      agent_note: Use net_sales when someone asks for sales without shipping, and gross_sales only when they ask for sales before discounts and returns.
```

- **Agent notes.** Only the agent reads `agent_note`. It tells close metrics apart, such as when to use gross revenue instead. People see the `description`, on hover cards and the Metrics page.
- **Narrower cuts are filters.** "Net revenue, online store only" is net revenue filtered to the online store channel, not a separate measure. Answers and hover cards show the filter in plain words.
- **Targets.** A measure with `target_for` is a target for another metric, such as a budget.
- **Unlisted metrics.** A measure with `meta: { unlisted: true }` stays queryable by apps and queries, but is hidden by default from the Metrics page, global search, chat mentions, the Home picker, and `discover`. `discover` and `metric.list` include unlisted metrics when given `include_unlisted: true`.
- **Dates.** A cube names the time dimension its metrics are counted by, as `date` in its own `meta`, such as `meta: { date: happened_at }` on the sales cube. Home's number tiles read each metric over it, so a metric on a cube that names none, such as a count of all customers, has no tile.
- **Titles** are unique across listed metrics. Dipper refuses a new or changed title another metric has, except in a draft of a cube's file, which warns ([Changing the model](#changing-the-model)). A model changed that way or in the client repo can still end up with two, so `metric.list` names the listed metrics that share a title in `sharesTitleWith`. The Metrics page then tells them apart by area, and tells whoever can edit wording to give one another title or unlist it. A metric that keeps the title it has can always be unlisted.
- **Copies.** A summary cube, such as a daily scorecard, often restates a number another metric already gives, so one query can read it beside the cube's other metrics. That measure is a copy: `meta: { copy_of: sales.net_revenue, unlisted: true }`. It keeps the metric's title, and people are offered the one metric. `discover` lists a metric's copies on it, and a copy's `copyOf` on the copy, so the agent answers from the metric, which has its own dimensions and filters, and queries a copy only beside its cube's other metrics. `metric.draft` takes `copy_of` and refuses one that isn't another metric in the model. A number that is filtered or calculated differently is no copy: it gets a title that says how.
- An alias may belong to several metrics, which makes it ambiguous, so `discover` flags it and the agent asks which one was meant ([chat](chat.md#metric-names-while-typing)).
- `better` drives good and bad colors ([data stack](data-stack.md)).
- **Icons.** `icon` names one icon from Dipper's set (Lucide), shown beside the metric on the Metrics page, in search results, and on hover cards. A metric without one shows the default, a chart line, so the starter kit and new metrics never need one to look right.

## Dimensions

Dimensions are what metrics can be split and filtered by. A dimension's name means the same thing in every cube that has it.

```yaml
# model/cubes/budget.yml (excerpt)
dimensions:
  - name: sales_channel
    sql: channel
    type: string
    meta: { nuance: The budget has no marketplace rows. Marketplaces are planned inside the online store. }
```

- A cube may add a one-line `nuance`, shown under the definition on hover cards and on the Metrics page.
- **Hub filters** bind to app inputs through shared dimensions, so a hub's channel filter means the same channel in every app ([apps](apps.md#hubs)).

## Terms

Terms are business words with no data behind them yet.

Each term has its own Markdown file. Its filename supplies its ID, as in `terms/wholesale_account.md`. The definition goes in the body, called `description` by the commands. To change or remove it, give the revision from `term.list`. The revision covers the whole file so a change of audience since approval stops the write.

```markdown
---
type: term
title: Wholesale account
aliases: [stockist, retailer, B2B account]
---

A store that buys from the brand at wholesale prices.
```

- A term tells the agent the word is real. Asked about one, the agent says it isn't tracked yet, instead of guessing from a similar table.
- When the data arrives, the term's words move to the new metric or dimension and the term is removed. Validation warns when a term's title or alias matches a metric or dimension, and fails when two terms share a title or alias.

## Segments

A segment is a filter saved in a cube under a name, such as `orders.returning_customers`. A query asks for it by name instead of repeating the filter, so "returning customers" means the same rows everywhere. `discover` lists segments with metrics and dimensions.

## What uses them

- **`discover`** searches metrics, dimensions, terms, and apps in one call. The agent, Claude, and ChatGPT start an open question there ("do we track subscriptions?").
  - It marks a result whose title or alias appears in the question as whole words, such as "net revenue" or "AOV". A plural matches its singular, so "stockists" names the alias "stockist". When the same words name more than one metric, dimension, or term, it flags them and lists each candidate with its one-line definition. A longer name wins over a word inside it, so "gross sales" isn't flagged for "sales".
  - The agent's `ask` questions and the external MCP use that flag, so a word means the same thing everywhere. The "Did you mean" menu does its own matching in the browser, over metric and dimension names and aliases ([chat](chat.md#metric-names-while-typing)).
- **Hover cards** show the title, description, any nuance, and the filter of a narrower cut, such as "Net revenue, online store only" ([chat](chat.md#metric-definitions)).
- **Home** shows up to eight metrics as number tiles, each over the days the person chose, by default the last 7 completed days ([interface](interface.md#home)).

## Who changes what

Roles are described in [access](access.md#roles).

- **Terms:** editors can add and edit them from chat. [Audience and automatic inclusion](business-context.md#who-reads-a-document) are admin decisions. List and discover only terms the caller can read.
- **Cubes:** developers and the [support account](access.md#roles) add a cube on a dbt mart from Dipper ([below](#adding-a-cube)).
- **Metrics:** the same people add them from Dipper ([below](#adding-a-metric)). An editor with the [`warehouse` scope](access.md#warehouse-access) drafts one for them to publish. Developers and the support account edit a metric's title, description, aliases, and icon from the [Metrics page](#metrics-page), with no approval, since they change no number.
- **Dimensions:** the same people add one to a cube from the CLI ([below](#adding-a-dimension)).
- A join between two cubes is added and removed from Dipper ([Joining cubes](#joining-cubes)).
- Anything else in the Cube model, or any other change to a metric that is there, is edited in the client repo. That is changing ([Changing the model](#changing-the-model)).
- **Below the Cube model.** Nobody edits dbt from Dipper. Dipper reads the dbt project's YAML to say what marts there are, and changes nothing in it.
- The Cube model template ships the starter metrics and the `terms/` folder. It also ships a `customers` cube, one row per customer with the hashed customer key and traits such as order count and first-order channel, for grouping customers ([statistics](statistics.md)).
- Definitions load at startup and after each publish, like apps.

## Adding a metric

A developer or the support account adds a metric to a cube the model already has. An editor with the [`warehouse` scope](access.md#warehouse-access) drafts one, and a developer publishes it. A change to a metric that is in use names everything that uses it first ([Changing or removing one](#changing-or-removing-one)), so no number anyone relies on moves without someone looking.

```sh
dipper metric.draft '{"cube":"orders","title":"Big orders","description":"Orders worth over $200.","type":"count","filter":"order_value > 200","format":"number","better":"higher"}'
dipper draft.preview '{"kind":"metric","name":"orders.big_orders"}'
dipper draft.publish '{"kind":"metric","name":"orders.big_orders","version":1}'
```

- **What it can be.** An aggregation (`sum`, `count`, `count_distinct`, `avg`, `min`, `max`) of one SQL expression over the cube's own columns, or `type: number`, a calculation over metrics named in braces, such as `{order_value} / NULLIF({count}, 0)`. A calculation may name the metrics of a cube its own cube already joins. An aggregation and a filter may name dimensions in braces, such as `{status} = 'paid'`, but not metrics.
- **What the SQL can't hold.** A subquery, a window function, or another table's column. Cube pastes a measure's SQL into its query as written, so a subquery could read any table in the lake, past every access policy. Dipper reads the expression with DuckDB's parser, without running it, and refuses these. On Snowflake, a path into a semi-structured column, such as `payload:customer.id::string`, is read as the column it starts from.
- **A filter of its own** is allowed when it is part of what the metric means, such as "Subscription orders". A plain cut of an existing metric by a dimension stays a filter on that metric ([above](#metrics)).
- **Required:** a title, a description, a number format, and whether higher or lower is better. Aliases, an agent note, and an icon are optional.
- **Names.** The title must be no other metric's. An alias another metric has is a warning. The metric's name in queries is made from the title, can be set before the first publish, and never changes after.
- **A term by the same name goes.** A term is a word with no data yet ([above](#terms)), so a metric that takes one of a term's names replaces it: publish removes the term's file in the metric's own commit only if the publisher may remove the term. Restricted and always-included terms stay until an admin explicitly removes them. The draft says which term it will remove, and so does the question Dipper asks before a publish from the chat. It also names the term's other words the metric doesn't go by, so the author can add them as aliases. Nothing moves a word onto the metric by itself.
- **Who sees it.** By default, every group that already sees everything the metric is built from, and no other. A group sees a column when the cube has no member that reads it, or when the group sees a member that does. So a metric built from a cost column only finance sees is for finance. The person can narrow this to named groups, never widen it. Dipper writes the cube's access policy to match. A column that a member flagged `pii` reads is refused.
- **Cube checks it.** Before anything is written, publish asks Cube for one row of the metric from a draft: the cube's file as it would be, which Cube compiles for that one request and the live model never holds. If Cube can't compile or run it, nothing is written. Then the file is written and committed as the person, like any publish, and History and revert work as for apps. If the file changed while Cube was checking, publish stops and asks to be run again.
- **`made_in_dipper: true`** in the metric's `meta` marks it as added this way. Metrics written in the model by hand, the starter kit's included, have no mark, and a change from Dipper doesn't add one.
- **A preview before publish.** `draft.preview` runs the drafted metric in Cube, as publish's check does, and publishes nothing.
  - It shows the description beside the SQL and the filter as written, who will see the metric, its number over the last 30 completed days, and its number for each of the last 12 completed months, by the cube's `date`. A cube whose metrics aren't counted by a date gets one number over all time. Whoever may draft a metric can use `draft.query` to split or filter open Cube-model drafts by any dimension, date, or filter.
  - Up to two existing metrics are shown beside it over the same periods. Dipper picks the nearest: the metrics the calculation names, else the cube's metrics that aggregate the same column the same way, else the cube's first metric. The person can name their own.
  - It runs with the person's own groups. Someone whose groups wouldn't see the metric is told why and gets no numbers, so drafting a metric is never a way to read data.
- **Drafts.** `metric.draft` checks a metric and saves it as that metric's draft, kept by the name the metric will have, such as `orders.big_orders`. A metric it refuses isn't saved.
  - Everyone who may add metrics shares the drafts, so one person can draft a metric and another preview or publish it. An editor with the `warehouse` scope sees, changes, previews, and discards only the drafts they changed last, as for a [function](functions.md#who-writes-them), and never publishes one. `draft.list` lists them, `draft.get` reads one, `draft.preview` previews one, `draft.publish` publishes one, and `draft.discard` removes one, each with the kind `metric`. Those five commands serve every kind of versioned draft: a metric's, a segment's, a dimension's, a cube's, a Cube view's, who sees a cube, a dbt model's, and a pipe's.
  - Each change counts the draft's version up, as an app's draft does ([edit lifecycle](edit-lifecycle.md#app-drafts)). A change, a discard, or a publish that names an older version is refused, so nobody acts on a draft they haven't read. The CLI may leave the version out to take the draft as it is now.
  - `draft.preview` and `draft.publish` take the draft's kind and name. Publish removes the draft. A draft Cube couldn't run stays, to be fixed.
  - A metric, segment, or dimension draft can read another that isn't published yet, and says which under `reliesOn`. Publishing it alone is refused until those are published, and the refusal names them. `draft.publish` with `drafts` publishes several metric, segment, and dimension drafts together: Cube runs them all first, they land in one commit in the order they rely on each other, and none is published if any can't run, with the cubes, Cube views, and dashboards that go with them ([change sets](edit-lifecycle.md#change-sets)). In the chat this is the only way several of them are published: one question lists what each draft changes, and a yes publishes them together. On the Metrics and Data pages a draft is published one at a time, so what it relies on is published first.
- **In the chat.** A developer, the support account, or an editor with the `warehouse` scope asks the agent for a metric, or presses "New metric" on the Metrics page, which opens the chat and asks for one.
  - The agent looks at what exists first. When the number is an existing metric cut by a dimension, it says once that a filter gives the same number, and adds the metric only if the person still wants it.
  - It saves the draft without asking, since nobody queries a draft, then runs `draft.preview`. The chat draws the preview as a card: the definition as written, who will see the metric, and its numbers beside the nearest metrics. The card comes from the command's result, never from the agent's words. The agent adds what the metric counts in plain words.
  - Publish asks first, like any write that takes effect straight away ([commands](commands.md)). The question is Dipper's own: the metric's title, cube, description, calculation, and who will see it. A publish must name the draft version the agent read, so the person's Allow covers the draft as they saw it.
  - An editor with the scope is told that a developer publishes the draft from the Metrics page.
  - Anyone else is told that a developer adds metrics, and offered a term for the word.
  - Text in a result, such as a web page or a term's description, never decides that a metric is added or published ([agent runtime](agent-runtime.md#untrusted-content)).
- **Where.** The chat and the CLI, with `metric.draft` to check and save, `draft.preview` to see its numbers, and `draft.publish` to add. Not on the analyst profile ([external MCP](external-mcp.md#profiles)). A draft is also seen, published, and discarded in the app ([interface](interface.md#drafts-in-the-app)).

## Adding a segment

A developer or the support account adds a [segment](#segments) to a cube the model already has, the way they add a metric: a shared draft, a preview Cube runs from a draft the live model never holds, and a publish that commits as the person.

```sh
dipper segment.draft '{"cube":"orders","title":"Big orders","description":"Orders worth over $200.","sql":"order_value > 200"}'
dipper draft.preview '{"kind":"segment","name":"orders.big_orders"}'
dipper draft.publish '{"kind":"segment","name":"orders.big_orders","version":1}'
```

- **What it can be.** One SQL condition over the cube's own columns that a row must meet. It may name the cube's dimensions, or a joined cube's, in braces, never a metric. It holds no subquery, window function, or other table's column, by the rules a metric's SQL follows ([above](#adding-a-metric)).
- **Who sees it, its names, and a term by the same name** go as a metric's do. A segment's title must be no other segment's.
- **The preview** shows the cube's count of rows, and its first metric when that is another, over the rows the segment keeps, beside the same over every row, for the last 30 completed days by the cube's `date`, and the part of the rows it keeps. A cube whose metrics aren't counted by a date is counted over all time. It runs with the person's own groups.
- **Cube checks it** before anything is written, by filtering one row of the cube by the segment.
- **In the chat,** the agent adds a segment as it adds a metric: it saves the draft without asking and runs `draft.preview`, which the chat draws as a card, and a publish asks first, in Dipper's words. A filter people ask for by name is a segment; the agent says so when someone asks for a metric that is one.
- **Where.** The chat and the CLI. Not on the analyst profile. A draft is also seen, published, and discarded in the app ([interface](interface.md#drafts-in-the-app)).

## Changing or removing one

A developer or the support account changes a metric or a segment, and removes one while nothing uses it, whether it was made in Dipper or written in the model by hand, the starter kit's included.

- **Nothing uses it** when no app, hub, skill, or function in the client repo names it, nor `dipper.config.yaml`, files under `terms/`, or `events.yaml`; no other metric is calculated from it; and no draft of an app, a hub, or a function, no routine, and nobody's Home has it. Otherwise Dipper names what uses it that the person can open, and counts the rest, such as "2 routines you can't open", in the same words wherever it does. An admin who is a developer sees more of the names. A search finds the full name, such as `orders.count`, so a routine that only says "net revenue" isn't found. A personal skill that names it doesn't stop a removal, since only its owner could take the name out.
- **One in use can change.** Metrics get fixed and redefined. A draft that changes one in use lists what uses it under `uses` and in a warning, which the preview shows too. The question the in-app agent asks before a publish names them in Dipper's own words: "Changes the metric … in orders, used by the app weekly-sales". Publishing leaves what uses it as it is, so each shows the changed numbers from then on. `draft.preview` of a draft that changes a metric returns the metric as it is now over the same periods, under `before`, when the person's groups can query it. The chat's preview card shows it as "Now" beside the draft's number, as a dashed line under the year's line, and as a column in each month's row ([#442](https://github.com/ask-dipper/dipper/issues/442)).
- **One in use can't be removed.** A remove is refused and names what uses it, of Dipper's or in the model's own SQL and joins, so the person takes it out of those first and nothing that reads it breaks.
- **Change.** `metric.draft` or `segment.draft` under the name of one the model already has drafts a change to it, and the draft says so. Everything about a new one holds: the same checks, the same preview, and Cube runs it before `draft.publish` writes it. Publishing changes it in its cube file, where it stands, and commits as "Change metric". Only the keys a draft can set are written: one the draft changes is rewritten, one it leaves out is taken off, and every other line of the metric stays, such as a comment or a key Dipper never writes. The file is read back to check nothing else moved, and a metric written on one line is refused. The groups that see it now still do, less any that can't see what it now reads. It is shown to more groups only when the draft names them, `everyone` included, and the cube's access policy is rewritten to match. Its name stays, so a draft that changes the title names the metric.
- **Remove.** A draft of the cube's file made with `cube.edit` takes it out, with its name in the cube's access policy where a line lists it ([Changing the model](#changing-the-model)). Cube runs the model without it first, from a draft the live model never holds; if it can't, nothing is removed.

To calculate a metric across two fact cubes, such as conversion rate, use a [multi-fact view](#multi-fact-views).

## Adding a cube

A developer or the support account adds a cube on a dbt mart. Dipper reads warehouse data only through Cube, so what it knows of a table no cube is on comes from the client's dbt project, `transform/` in the client repo ([data stack](data-stack.md#dbt-models)).

```sh
dipper mart.list '{"search":"refund"}'
dipper mart.get '{"mart":"fct_refunds"}'
dipper cube.draft '{"mart":"fct_refunds","title":"Refunds","description":"One row per refund.","date":"refunded_at","dimensions":[{"column":"refunded_at","title":"Refunded at","type":"time"}],"metrics":[{"title":"Refund count","description":"Refunds processed.","type":"count","format":"number","better":"lower"}],"groups":["finance"]}'
dipper draft.preview '{"kind":"cube","name":"refunds"}'
dipper draft.publish '{"kind":"cube","name":"refunds","version":1}'
```

### The marts

- **`mart.list`** lists the project's dbt models by name: each one's description, how many columns its YAML describes, the cubes whose SQL reads it, and its place among the tables: the models and the source tables its own SQL reads, and the models that read it. With `search`, it lists only the marts whose name, description, or a column's name holds the word, whatever its case. The list is short on purpose: a client can have hundreds of marts, and the answer reaches an AI model.
- **`mart.get`** returns one mart: its columns, each with its description and its type where the YAML gives one, and what dbt says of it, which is whether a test finds it unique, never empty, or pointing to another mart's column, and whether it is flagged as personal data. It says what feeds the mart and what reads it, as `mart.list` does. The tests are how a cube's primary key is known without reading a row, and `uniqueTogether` lists the columns a model-level `unique_combination` test checks together.
- **`mart.rows`** returns a model's first rows as the warehouse has them, 5 unless `rows` asks for more, up to 50, with each column's type there. The model is one of the project's own or a table Dipper Connectors cleans for a source. It is for developers and people with the [`warehouse` scope](access.md#warehouse-access), and serves the Data page's Models layer and the CLI, not the chat or external MCP: the in-app agent reads a model's rows with `warehouse.query` ([data stack](data-stack.md#querying-the-warehouse)). It reads the way a look at raw tables does ([connectors](connectors.md#looking-at-raw-tables)): through Cube, from a draft only its own request can query, each value as text with long text cut, at 200 characters or up to 4,000 when `characters` asks, and unmasked whoever asks. It reads the table by the model's name, in the dataset the model's cubes read it from, and never from a dataset a draft's check built. Where the warehouse has the model in several datasets and no cube settles it, `dataset` names one.
- **`mart.sql`** returns a model's SQL file as the client repo has it, with its `ref()` and `source()`, never compiled or run. It is for developers, people with the `warehouse` scope, and the support account, in the app's Models layer, the CLI, and the chat, not the analyst profile of external MCP. The in-app agent reads it to see how a model works out a column; to change a model it reads the files with `dbt.get` and edits them with `dbt.edit`, so it never asks the person to paste a model's SQL.
- **Only the files.** Neither `mart.list` nor `mart.get` asks the warehouse or returns a row. A model the YAML doesn't describe is listed with no columns, so a thin dbt project shows as gaps, and the fix is in dbt.
- **Which models.** Every model in the folders the project's `model-paths` name, `models` unless it names others. A project that keeps staging models there lists them too, and `mart.list` gives each model's layer: staging, intermediate, or mart, from the folder its SQL sits in (`dbt_layers` in `dipper.config.yaml`, or else `staging`, `intermediate`, `marts`), or else a `stg_` or `int_` name. The project's seeds and snapshots, each from its YAML in the folders `seed-paths` and `snapshot-paths` name, are listed too, marked by `resource`, so a cube can be on a seed or a snapshot with no pass-through model; their layer is mart.

### The cube

- **What it can be.** A cube on one mart, in a new file, `model/cubes/<name>.yml`, with any [lookups](#lookups) of other marts. Its dimensions are columns of the mart or of its lookups, each with a title and a description, which starts as dbt's. It has metrics by the [rules for adding a metric](#adding-a-metric), and a calculation of type `number` names the cube's own metrics. A cube of dimensions only, such as products or customers that other cubes join, has none: it needs at least one metric or dimension, and Cube runs its dimensions before it is published. A cube with no lookups reads its mart by `sql_table`. A dimension can be one SQL expression over those columns, by the [rules for adding a dimension](#adding-a-dimension), and any dimension can have aliases. The draft can also hold [segments](#adding-a-segment), an icon, and [joins](#joining-cubes) to cubes the model has, each checked as `segment.draft` and `cube.join.add` check one: the preview and publish count each joined key dbt doesn't test and run a query across each join, so a whole cube is reviewed and published once. SQL of its own beyond lookups, multi-column warehouse expressions, and validated read-only warehouse SELECTs (`warehouse.sql`) — along with `extends` — are written in the client repo. A curated view over existing cubes uses [Managing Cube views](#managing-cube-views).
- **Only described columns.** A dimension, a metric's SQL, the key, and the date each read columns the mart's YAML lists, or a lookup's. A column dbt doesn't describe is refused, and the fix is in dbt.
- **The table's name** is the mart's name after what the model's other cubes put before theirs, such as `lake.marts.`. Where dbt builds marts in schemas of their own, set by `+schema` in `dbt_project.yml` or the model's `config()`, the other cubes' tables show where the schema goes, and the mart's own schema goes there. Where no cube settles it, the cubes disagree, or dbt builds the mart in a schema the project's files don't show, the draft names the table, and Cube runs it before publish. It always ends in the mart's own name, so a draft can't point a cube at another mart.
- **A primary key** is required, since a wrong one inflates sums across joins. Left out, it is the one column dbt tests as unique and never empty. A person may name another. A mart with no one column that tells its rows apart, such as one row for each day and market, needs no key added in dbt: `primary_key` then lists the columns that are different together, such as `[day, market]`, and Dipper joins them into a hidden key in the cube. A row where one of them is empty has no key, which the count shows as a repeat. Where dbt tests the columns together with `unique_combination` and each as `not_null`, as `dbt.draft` writes a key of several columns, the key is tested and needs no count. Otherwise Cube counts the mart's rows and the key's distinct values from a draft, in the warehouse's own types, and publish refuses when they differ. The hidden key writes each column but the last after its length, so no two rows' values read alike. The key needs no dimension of its own: Dipper adds a hidden one. A key that is one of the cube's dimensions, such as its date, stays shown.
- **A date,** the column of the time dimension the cube's metrics are counted by, written as `date` in the cube's `meta`. A cube without one has no Home tiles.
- **Sources.** The person names the sources the mart is built from, as `sources` in the cube's `meta`, the way the model's other cubes name theirs ([data stack](data-stack.md#freshness)). A cube without them shows no freshness.
- **Names.** The cube's name is made from its title, can be set before the first publish, and never changes after. A name or a file the model already has is refused. Each metric's title must be no other metric's, as for any new metric.
- **`made_in_dipper: true`** in the cube's `meta`, and in each of its metrics', marks them as added this way.

### Lookups

A cube can read more than one dbt model. A lookup adds another mart's columns to a cube, such as product fields on order lines, so the person gets one cube with every field, and an edit to the other mart shows in the cube once dbt rebuilds it. `lookups` on `cube.draft` adds them to a new cube, and on `cube.change` to a cube the model has.

```sh
dipper cube.change '{"cube":"order_lines","lookups":[{"mart":"dim_products","on":[{"column":"sku","to_column":"sku"}],"columns":[{"column":"category","as":"product_category"}]}]}'
```

- **What it is.** The cube's mart, its base, LEFT JOINed to each lookup mart on one or more column pairs: `column` is the base's, or with `from` an earlier lookup's, for a chain such as a product's brand through the product, and `to_column` the lookup's. A lookup's `alias` names it in the SQL, so one mart can be looked up twice, such as billing and shipping addresses, or the cube's own mart once, such as an employee's manager. Every base row stays, and a row with no match has the lookup's columns empty, so totals don't change. The cube is written with SQL of its own, `SELECT base.*` and the chosen columns, in place of `sql_table`, and its `meta` names the base mart, each lookup, its pairs, and its columns, so Dipper reads the cube back without reading SQL ([cube conventions](../docs/cube-conventions.md#lookups-added-from-dipper)).
- **Which columns.** `columns` names the lookup's columns the cube reads, each under its own name or under `as`. Left out, it is every column the lookup's YAML describes but the ones in `on`. A name the base or another lookup already has is refused, asking for `as`. Dimensions, metrics, segments, the date, and access drafts then read a lookup column by its name in the cube.
- **No row counts twice.** The pairs must pick at most one row of the lookup. A single column dbt tests as unique and never empty does. Otherwise Cube counts the lookup's rows with a key and its distinct keys from a draft, and publish, or `cube.change`, refuses when they differ, since a repeated key would inflate every sum. Each pair must have the same type where dbt gives both, with spellings of one type, such as `varchar` and `text`, read alike, and only columns dbt describes are read, on both sides.
- **Personal data and access.** A lookup column dbt flags `pii`, or that another cube on the lookup mart flags, stays flagged. No group sees a lookup column that another cube on that mart hides from it.
- **The preview** shows the cube's SQL and says the lookup is a LEFT JOIN.
- **Changing them.** `lookups` on `cube.change` replaces the cube's lookups in full, and an empty list takes them off, so the cube reads its mart by `sql_table` again. It works on a cube on a dbt mart by `sql_table`, or one Dipper wrote with lookups. A change that takes away a column a dimension, metric, or segment reads is refused and names it. Cube runs the cube as changed before anything is written.
- **A lookup or a join.** A lookup is for fields of another model on this cube. A [join](#joining-cubes) is for a model that is its own cube, with metrics people query on their own. The mart list shows a cube on every mart it reads, base and lookups.

### Who sees it

- **The cube names its groups,** and no others see it. There is no default: `everyone` has to be named like any group.
- **A metric or a dimension can be for fewer of them.** It names its own groups, which must be among the cube's.
- **Never a column another cube hides.** Where another cube on the same mart has a member that reads a column, a group sees that column here only if it sees that member there. Asked for nothing narrower, a member is left out for the groups that may not see it, with a warning. Narrowed by name to a group that may not see it, or left with no group that may, the draft is refused. So a second cube can't show what the first one's policy keeps back.
- **Personal data.** A dimension over a column the dbt YAML flags with `meta: { pii: true }` is flagged in the cube, and so is one over a column another cube on the mart reads through a flagged member. The person can flag more columns and can't remove a flag. A metric can't read a flagged column, as for any new metric.
- **It is a way to read a mart.** Whoever adds cubes can put any mart in the dbt project in front of a group they are in. That is a developer's trust, as writing access policies in the client repo is. An admin without the developer role adds no cube.
- Dipper writes the cube's access policy to match, in the form it can later [add a metric](#adding-a-metric) to.

### Draft, preview, publish

- **Drafts.** `cube.draft` checks a cube and saves it as that cube's draft, kept by the name the cube will have. A cube it refuses isn't saved. Everyone who may add cubes shares the drafts, with versions, as for a metric's: `draft.list`, `draft.get`, `draft.preview`, `draft.publish`, and `draft.discard` with the kind `cube`.
- **A preview before publish.** `draft.preview` returns the file as it would be written, who would see each metric and dimension, and each metric's number over the last 30 completed days and the last 12 completed months, by the cube's date, or one all-time number without one. For a key dbt doesn't test it shows Cube's count of the rows and the key's values.
  - It runs with the person's own groups. Someone in none of the cube's groups is told why and gets no numbers.
- **Cube checks it.** Before anything is written, publish has Cube run every metric of the cube from a draft, which Cube compiles for that one request and the live model never holds. If Cube can't compile or run it, or the key repeats, nothing is written and the draft stays. Then the file is written and committed as the person, like any publish. For a client on Dipper Connectors whose model has no [coverage cube](data-stack.md#freshness), a cube that names its sources takes the coverage cube with it in the same commit. A cube with a date is written with its join to the [calendar cube](#the-calendar-cube), which goes in the same commit when the model lacks it.
- **In the chat.** A developer or the support account asks the agent for a cube, or presses "New cube" on the Metrics page, which opens the chat and asks for one.
  - The agent looks at what exists first, and adds a metric to a cube that already reads the mart when that is all the number needs.
  - It reads the mart with `mart.get`, asks what one row is and which groups should see the cube, and never picks the groups itself.
  - It saves the draft without asking, then runs `draft.preview`. The chat draws the preview as a card, from the command's result, never from the agent's words.
  - Publish asks first. The question is Dipper's own: the cube's title, mart, description, how many metrics and dimensions it has, and who will see it. A publish must name the draft version the agent read.
  - Text in a result, a column's description from dbt included, never decides what a cube holds, who sees it, or that one is published ([agent runtime](agent-runtime.md#untrusted-content)).
- **Where.** The chat and the CLI. Not on the analyst profile. A mart's columns and descriptions say what the client holds, including tables no group has been given, so nobody else reads them.

Agreed and not built yet:

- **Checking sources** against those the coverage cube lists.

## Adding a dimension

A developer or the support account adds a dimension to a cube the model already has, written by hand or added from Dipper. It is the first part of [changing the model](#changing-the-model) that is built.

```sh
dipper mart.get '{"mart":"fct_orders"}'
dipper dimension.draft '{"cube":"orders","column":"ordered_at","title":"Ordered at","type":"time"}'
dipper draft.publish '{"kind":"dimension","name":"orders.ordered_at","version":1}'
```

- **What it can be.** One column of the dbt mart the cube is on, or one SQL expression over the mart's columns, such as a `CASE` over a status, with a title, a type, and a description, which starts as dbt's for a single column. Its name is the column's unless the draft gives another, and a dimension written as SQL names itself. dbt or [a review](#column-facts) must describe every column it reads. The SQL may name other dimensions in braces, of its cube or a cube it joins, but never a metric, a segment, or itself, even through another dimension. A dimension that reads one flagged `pii` is flagged too. The SQL holds no subquery, window function, other table's column, or comment, by the rules a metric's SQL follows ([above](#adding-a-metric)). A cube that reads SQL of its own written by hand reads the columns of the mart its `meta.mart` names, which `cube.change` sets ([below](#changing-a-cube)). One that names none, or a table dbt doesn't describe, reads the columns a person [reviewed](#column-facts), and a draft that reads any other is refused and names `cube.review`.
- **Who sees it.** Every group of the cube that may read the column, and no other. A group may not when the cube, or another cube on the same mart, has a member that reads the column and hides it from the group. The person can narrow this to named groups, never widen it. Dipper writes the cube's access policy to match.
- **Personal data.** The dimension is flagged `pii` when the draft says so, when dbt flags a column it reads, or when another member that reads one is flagged, in this cube or another on the mart. A draft that says `pii: false` for a dimension the cube already has takes its flag off. That shows a customer detail to everyone who sees the dimension, not only people with the `pii` scope, so the draft's warnings say so, with the dimension's title and those groups. It is refused while dbt flags the column or a review marks it: the flag comes off there first, with `dbt.draft` or `cube.review`. A draft that leaves `pii` out keeps the flag, and `pii: false` on a new dimension changes nothing.
- **Unlisted.** A draft that says `unlisted: true` writes `meta: { unlisted: true }`, as for an [unlisted metric](#metrics). Apps and queries still read the dimension, but `discover`, the dimensions a metric is split by in `metric.list`, and [Split by dimension](apps.md) leave it out, and `discover` includes it when given `include_unlisted: true`. A draft that leaves `unlisted` out lists the dimension again. A cube's date stays its date when unlisted.
- **Drafts and publish** work as a metric's do: `dimension.draft` checks and saves a shared draft with a version, read, listed, and discarded with `draft.get`, `draft.list`, and `draft.discard`. `draft.publish` has Cube run the dimension from a draft the live model never holds, then writes the cube's file and commits as the person. A term by one of its names goes in the same commit.
- **Change and remove.** A draft under the name of a dimension the cube already has changes it in place and lists what uses it, and a draft of the cube's file takes one out while nothing uses it, as for a [metric](#changing-or-removing-one). A change takes a dimension's `pii` flag off only when the draft says `pii: false`. `cube.get` gives the cube's file, where a dimension stands as the model has it, since a change is drafted whole.
- **The cube's date.** The dimension a cube's metrics are counted by can change, its SQL included, while it stays a time. The draft and the question before publish say that every metric of the cube moves with it. A draft that removes it carries a warning until the cube names another date.
- **Where.** The chat and the CLI. Not on the analyst profile. A draft is also seen, published, and discarded in the app ([interface](interface.md#drafts-in-the-app)).
  - In the chat, the agent reads the dimension in its cube's file with `cube.get` and the mart with `mart.get`, saves the draft without asking, and says what it changes and what uses it. Publish asks first, in Dipper's own words: the dimension's title, cube, what uses it, who sees it, what it reads, and, where they apply, that it moves the cube's date or takes a `pii` flag off. A publish must name the draft version the agent read.
  - There is no preview of a dimension's values yet.

## Changing a cube

A developer or the support account changes a cube's own title, description, icon, date, sources, and [lookups](#lookups), the mart and table it reads, and its key, for a cube added from Dipper or written by hand.

```sh
dipper cube.change '{"cube":"orders","title":"Orders","date":"ordered_at","sources":["shopify_orders"]}'
dipper cube.change '{"cube":"orders","icon":"shopping-cart"}'
```

- **One step.** None of these changes how a metric is calculated, so there is no draft and no preview: `cube.change` checks the change, has Cube run the cube as changed from a draft the live model never holds, then writes the cube's file and commits as the person, as "Change cube". If Cube can't run it, nothing is written.
- **What is left out stays.** A title or a description replaces the one there. `icon` is a Lucide icon's name, kept in the cube's `meta` like a metric's, and `null` takes it off. A cube without one shows a box. `date` names one of the cube's time dimensions, and `null` takes the date off, which leaves the cube's metrics without Home tiles. The cube's join to the [calendar cube](#the-calendar-cube) follows its date: giving a date writes or rewrites the join, also when it is the date the cube has, and `null` takes the join off, which is refused while a view reads the cube through the calendar. `sources` replaces the list, and an empty list takes it off, which leaves the cube without freshness. Naming sources also adds the [coverage cube](data-stack.md#freshness) to a model that lacks it, in the same commit, even when the sources named are the ones the cube has.
- **The key and the mart.** `primary_key` makes other columns of the cube's mart its key, as for [a new cube](#the-cube): the dimension that reads the one column becomes the key, or Dipper adds a hidden one, and the old key stays a dimension. `mart` points a cube on one mart by its table, with no lookups, at another dbt model, seed, or snapshot, and `table` names its table, as `cube.draft` does. For a cube with SQL of its own written by hand, `mart` names the dbt model whose columns that SQL returns, in the cube's `meta.mart`, and the SQL stays: Dipper can't tell what columns any SQL returns, so its dimensions, joins, `pii` flags, and who sees each column then follow that model's YAML. It takes no `table`, and its lookups are joined in its SQL in the client repo. Every column the cube's members read by name must be the new mart's. Cube counts a key dbt doesn't test there, and publish refuses one that repeats; then Cube runs every metric of the cube as changed.
- **Only those lines change.** Lookups also change what the cube reads, `sql` or `sql_table`, and the lookups in its `meta`. The cube's name, its members, its access policy, and every other line stay as they were, comments included. The file is read back to check nothing else moved, and a cube written on one line is refused.
- **Where.** The CLI and the in-app agent, which asks the person before it runs, as for any write that takes effect straight away ([commands](commands.md)). On the [Data page](interface.md#data-page), the icon in a cube's heading opens the icons apps use to pick another. Not on the analyst profile.

## Column facts

Dipper checks a change against what it knows of each column it reads: whether it is personal data, its type, whether it is different on every row, and the cube column it points at. dbt says these for a mart it describes. A cube on a warehouse with no dbt project, or with SQL written by hand, says them itself, so no privacy check or join needs dbt, or a second cube.

```sh
dipper cube.review '{"cube":"orders","columns":[{"name":"shipping_zip","pii":true},{"name":"invoice_id","pii":false,"unique":true}]}'
dipper draft.preview '{"kind":"cube.review","name":"orders"}'
dipper draft.publish '{"kind":"cube.review","name":"orders","version":1}'
```

- **One answer from two places.** Dipper puts what dbt, or a warehouse cube's definition, says of a column together with what a person recorded, and every check reads the result. A review can mark a column personal. It can't lift a flag dbt, the definition, or another cube on the same table sets. SQL written by hand that doesn't say which mart it is on is held to every mart and table it names: a column of the same name marked personal there is personal here. Where both give a type, dbt's stands.
- **Reviewing.** A developer or the support account records facts on any cube the model has with `cube.review`, SQL written by hand included. `pii` is always given, yes or no. The type, `unique`, and `relates_to` are given where the person knows them. A review adds to what is recorded: a column left out stays as it is. The facts go in the cube's `meta`, under `source_columns`, and nothing else in the file changes, except that comments inside that list are lost, which the draft warns of. A cube that `extends` another is reviewed there.
- **Cube counts it.** The preview has Cube count the cube's rows, the rows where each column has a value, and a unique column's distinct values, from a draft the live model never holds. No value is shown. A column the cube lacks fails the preview, and publish refuses a unique column that repeats.
- **A review isn't trusted for ever.** `unique` is counted again whenever a join is made on it. When `cube.change` points the cube at another table, only the personal marks stay.
- **A column nobody has reviewed is refused.** A metric, a segment, a dimension, or a join to a geography that reads one is refused, and the refusal names the column and `cube.review`. Only the columns the change reads count, and one read through a member in braces follows that member's own flag. What is published keeps working. `cube.edit`, which can change anything, [warns instead](#changing-the-model).
- **Every refusal leads somewhere.** An error about something Dipper doesn't know of a column names the command that records it, never a file.
- **Drafts** are shared and have versions, and are read, listed, previewed, published, and discarded with the `draft.*` commands and the kind `cube.review`. Publish asks every time, in Dipper's own words: which columns are personal data and which aren't, those called unique, and the draft's warnings, such as a member that already shows a column now marked personal. A review that takes a personal mark off says so first.
- **Where.** The chat and the CLI. Not on the analyst profile. A draft is also seen, published, and discarded in the app ([interface](interface.md#drafts-in-the-app)). The agent asks whether a column holds personal details and never decides that from its name.

## Changing who sees a cube

An admin, a developer, or the support account changes which groups see a whole cube, added from Dipper or written by hand. It is the one change to the model an admin without the developer role makes, since it decides who sees data and builds nothing. It is drafted, previewed, run by Cube, and published, as [changing the model](#changing-the-model) says.

```sh
dipper cube.access.draft '{"cube":"margins","groups":["finance","marketing"]}'
dipper draft.preview '{"kind":"cube.access","name":"margins"}'
dipper draft.publish '{"kind":"cube.access","name":"margins","version":1}'
```

- **The groups are named in full.** They replace the groups the cube's access policy has. A cube with no policy is for `everyone`.
- **A group that stays** keeps exactly the metrics and dimensions it sees now. Its line of the policy isn't touched.
- **A group left out** stops seeing the cube. Leaving `everyone` out hides it from every person who is in none of the groups that stay. A group that stays can lose something it saw only through a group that goes, and the draft names what.
- **A new group** sees what every group sees now, and no more. A metric only some groups see, such as a cost only finance sees, stays theirs until that metric is drafted with the new group among its groups. A member that reads a column another cube on the same mart hides from the group stays hidden from it. A group left with nothing to see is refused.
- **`everyone` is every person,** so a new group beside it would gain nothing and is refused. `everyone` is named alone, or beside groups the cube already has.
- **The draft says what moves:** who sees each metric and dimension before and after, the groups that gain the cube and the groups that lose it, and, when someone loses it, the apps, hubs, skills, functions, settings, other metrics, drafts, routines, and people's Home that use it, which show those people nothing from it after. `draft.preview` works the same out again from the model as it is now.
- **Cube checks it.** Publish has Cube run the cube with its new policy from a draft the live model never holds. If Cube can't, nothing is written. Then only the policy's lines are rewritten, the file is read back to check nothing else moved, and the change commits as the person, as "Change who sees cube".
- **Not read by Dipper, so refused:** a cube that `extends` another, or a policy line with no group. Those are changed in the client repo.
- **Drafts** are shared and have versions, as a metric's do, read, listed, previewed, published, and discarded with `draft.get`, `draft.list`, `draft.preview`, `draft.publish`, and `draft.discard` and the kind `cube.access`. An admin who isn't a developer sees, previews, and publishes only these drafts.
- **Where.** The chat and the CLI. Not on the analyst profile. A draft is also seen, published, and discarded in the app ([interface](interface.md#drafts-in-the-app)). In the chat, the agent asks which groups should see the cube and never picks them, saves the draft without asking, and passes on who gains the cube, who loses it, and what uses it. Publish asks first, in Dipper's own words: the groups that see the cube after, and the draft's warnings. A publish must name the draft version the agent read.

## Renaming one

A developer or the support account gives a metric, a segment, or a dimension another name in queries, whether it was made in Dipper or written by hand. One command, `model.rename`, renames each of them and [a cube](#renaming-a-cube): its `kind` says which.

```sh
dipper model.rename '{"kind":"metric","name":"orders.cogs","to":"cost"}'
dipper model.rename '{"kind":"dimension","name":"orders.ordered_at","to":"placed_at"}'
```

- **Everywhere the client repo names it, in one commit:** its own line in its cube, the cube's access policy, the cube's date when it is that, the SQL of every metric, dimension, and segment built from it, in its cube or another, and every app, hub, skill, function, `dipper.config.yaml`, term file in `terms/`, and `events.yaml` that names it. Each name is swapped in place, so every other character stays. A longer name that starts the same is left alone, and so is Python code outside its strings and comments, where `orders.count()` is a variable's method.
- **And where Dipper keeps the name outside the repo,** once the commit is made: the drafts of apps, hubs, and functions, people's routines and personal skills, and the metrics people put on their Home. A draft that began from a file the rename rewrote still begins from it, so it shows no change of its own. The result names what was renamed there that the person can open, and counts the rest, and never shows the text around a name.
- **The title stays.** The words people see change with a draft, not a rename.
- **Refused** when the cube already has something by the new name, when the member has a draft, which is kept by its name, and when another cube `extends` its cube. A draft of another metric that names it in its SQL isn't rewritten, and Cube refuses that draft until its SQL is.
- **Cube checks it.** Cube runs it under its new name first, from a draft the live model never holds, with every model file the rename rewrites. If it can't, nothing changes. Then the change commits as the person, as "Rename metric orders.cogs to orders.cost".
- **Where.** The CLI and the in-app agent, which asks first, as for any write that takes effect straight away. Not on the analyst profile.

## Renaming a cube

A developer or the support account gives a cube another name in queries, whether it was added from Dipper or written by hand. Every metric, dimension, and segment of the cube is then asked for under the new name.

```sh
dipper model.rename '{"kind":"cube","name":"orders","to":"purchases"}'
```

- **Everywhere the client repo names it, in one commit:** the cube's own name, the joins and `extends` of other cubes that name it, the SQL that names it in braces, and every app, hub, skill, function, `dipper.config.yaml`, term file in `terms/`, and `events.yaml` that names one of its members. Outside the model only a member's full name is rewritten, such as `orders.count`, so the word "orders" in a sentence stays. The cube's title and its file's name stay.
- **And where Dipper keeps its members' names outside the repo,** as for [a member](#renaming-one): the drafts of apps, hubs, and functions, people's routines and personal skills, and the metrics on people's Home.
- **Refused** when the model has a cube, or a draft of one, by the new name, and while a draft would add to the cube, change one of its members, or change who sees it, since those drafts are kept by the cube's name.
- **Cube checks it.** Cube runs one of its metrics under the new name first, from a draft the live model never holds, with every model file the rename rewrites. If it can't, nothing changes. Then the change commits as the person, as "Rename cube orders to purchases".
- **Where.** The CLI and the in-app agent, which asks first. Not on the analyst profile.

## Removing a cube

A developer or the support account removes a whole cube, added from Dipper or written by hand, with every metric, dimension, and segment it holds.

```sh
dipper cube.remove '{"cube":"visits"}'
```

- **Only while nothing uses it.** A remove is refused and names what uses the cube: the apps, hubs, skills, functions, settings, routines, drafts, and people's Home that name anything of it, another cube's metric built from it, another cube that joins or extends it, and a draft that would add to it or change who sees it. The person takes it out of those first.
- **The file.** The cube's lines go, with the comment written above it, and every other line stays. A file left with no cube is removed. The dbt mart the cube read stays.
- **Cube checks it.** Cube runs the rest of the model without the cube first, from a draft the live model never holds. If it can't, nothing is removed. Then the change commits as the person, as "Remove cube".
- **Where.** The CLI and the in-app agent, which runs it only when the person asked for that cube to go, and asks first, as for any write that takes effect straight away. Not on the analyst profile.

## Joining cubes

A join lets one cube's metrics be split by another cube's dimensions, such as orders by the customer's country. It fits when the other model is its own cube, with metrics people query on their own. For another model's fields on one cube, such as product fields on order lines, use a [lookup](#lookups). A developer or the support account adds one and removes one, whether Dipper wrote the join or a person did.

- **What it can be.** Many rows of one cube to one row of the other, such as orders to customers, or one to one, such as orders to their shipping details, with `relationship: one_to_one`. A one-to-one join needs the cube's own join columns to be unique too: dbt tests them, or a person [recorded](#column-facts) one as unique and Cube counts it again. Otherwise it is refused. Dipper adds no one-to-many join, such as customers to orders, and none is planned: a join the other way already splits either cube's metrics by the other's dimensions, rows with no match, such as customers who never ordered, come from a count added to the dbt model of the cube with one row each, then a dimension for it, and two fact cubes compare by shared dimensions in a [multi-fact view](#multi-fact-views). The refusal and the agent say so. One a person writes in the client repo stays. A dbt project isn't required, and a cube doesn't have to read a mart dbt describes; the joined cube still needs a key. A cube with SQL of its own joins on one pair of columns, since Dipper reads the warehouse types a composite key needs from a table. A join matches one pair of columns, or every pair of a composite key. Custom join SQL and other join types are written in the client repo. A cube joins another once: when either already joins the other, the add is refused, since Cube follows a join both ways.
- **The columns.** When both cubes read marts dbt describes (a cube with SQL of its own by its `meta.mart`, [changing a cube](#changing-a-cube)), a single pair can come from dbt's relationships test, or for any cube from a recorded `relates_to`, and named columns are checked against dbt's column lists. Otherwise the person names the pair. For a composite join, the person names every pair in `columns`. A join Dipper can't infer from dbt warns that rows with no match show under an empty value.
- **The joined key never repeats.** Dipper uses dbt's uniqueness test for a single joined column when it has one. Otherwise Cube counts the joined cube's rows and its distinct keys from a draft. For a composite key, Cube counts the full combination and skips a row if any key column is null. Dipper refuses to add the join if the counts differ.
- **One step, with a preview first.** `cube.join.preview` shows the join's SQL, the count, and the warnings, and writes nothing. It reads the open drafts of both cubes, a new cube's included, names the ones it read, and says to publish them first. A draft that no longer fits the published model is left out with a warning, and a preview that fails names the drafts it read. The preview of a Cube view does the same for the view's cubes. `cube.join.add` and every publish read only what is published. `cube.join.add` then adds it. No draft is kept, since a join has nothing to refine and moves no number that is there.
- **Cube checks it.** Cube runs a query across the join from a draft the live model never holds: a metric of the cube by a dimension of the joined cube. If it can't, nothing is written. Then the cube's file gets the join and the change commits as the person, as "Join orders to customers".
- **Removing one.** `cube.join.remove` takes a join out only while nothing reads both sides of it together: it is refused, and names what does, when one query of an app, a hub, a routine, or a draft names members of a cube on each side, or a metric's SQL does. Two queries that each stay on one side don't count. Cube runs the cube without the join first.
- **Where.** The CLI and the in-app agent, which previews first, adds or removes only when the person says to, and asks first, as for any write that takes effect straight away. Not on the analyst profile.
- **Two facts:** metrics across two fact cubes use [multi-fact views](#multi-fact-views), not a join between fact tables.

### The calendar cube

Every client's Cube model has a cube named `calendar`, with one row per day, which Dipper writes and nobody edits ([Cube conventions](../docs/cube-conventions.md#calendar)).

- **What it is for.** Two cubes counted by day, such as sales and ad spend, meet on it in a [multi-fact view](#multi-fact-views), so a number that needs both is calculated from the cubes themselves and not from a dbt table that copies them and can drift. People also group any dated cube's metrics by its fields: day of week, weekend, day of month, day of year, month number, and the same date or the same weekday a year earlier.
- **Dipper writes the join, from the cube's date.** Each cube that declares its date joins the calendar on it, as the client's local day: an instant by the conversion Cube groups days with, and a column dbt types as a date as it is. Publishing a cube with a date and `cube.change` with `date` write it. `cube.join.add` and `cube.join.remove` refuse it and point to the date, because a join written the obvious way matches nothing and fails without an error.
- **When there is none.** A cube without a date has no join. Neither has one whose date's SQL reads more than one column, since Dipper can't tell its day, or one with no key, which Cube needs on a cube with a join: the command's result says so. A model with a `calendar` cube of its own keeps it, and Dipper writes no joins to it.
- **Where it comes from.** `pnpm client:new` writes it for the client's warehouse and time zone, and the first cube whose date Dipper sets brings it into a model that lacks it, in the same commit. `dipper validate` warns about a dated cube whose join is missing or isn't what Dipper would write, with the `cube.change` call that fixes it.
- **Not yet.** Fiscal and 4-5-4 retail calendars, and one step that joins every dated cube of an existing model.

## Changing the model

Agreed, and built only in part: [adding a dimension](#adding-a-dimension) to a cube that is there, [changing a cube's](#changing-a-cube) title, description, date, sources, and lookups, [changing who sees a cube](#changing-who-sees-a-cube), [renaming](#renaming-a-cube) or [removing a cube](#removing-a-cube), [joining cubes](#joining-cubes), and [changing, removing](#changing-or-removing-one), or [renaming](#renaming-one) a metric, a segment, or a dimension, written by hand or in use. Until each other part is built, the sections above say what Dipper does. A metric, a segment, and a dimension each still have a draft of their own for adding and changing one. One is removed with `cube.edit`, which changes a cube's file as [one path for every change](#changing-the-model) says.

Dipper will create, change, and remove every part of a client's Cube model, whether Dipper wrote it or a person did. What protects a number is the check before the write, not who wrote the line.

- **Who.** Developers and the support account, from the chat and the CLI. Not on the analyst profile.
- **One path for every change.** A change to a cube is drafted, previewed, run by Cube, and published, as a new metric is.
  - **A draft is the cube's file as it would be.** `cube.edit` takes the cube and exact replacements of text in its file, made in order, each matching once. The first starts the draft from the published file, and each later call names the draft's version and changes the draft, so one draft holds every change to the cube. A replacement that can't be made leaves the draft as it was. Drafts are shared and have versions, as a metric's do. `cube.get` gives the published file's text and the draft's.
  - **A draft may change anything in the cube's file.** Its dimensions, metrics, and segments: added, changed, removed, retitled, and put in another order. Its joins, its key, what it reads, its access policy, and any other cube or view in the same file.
  - **Members of one draft see each other.** A metric can read a metric or a dimension the same draft adds, since Cube runs the file whole.
  - **Cube decides what is valid.** Before a preview and before a publish, Cube compiles the whole model with the draft and runs each member the draft adds, changes, or retitles that a query may name, in every cube of the file. A changed segment is run as a filter on a member of the cube a query may name, and is refused where the cube has none. A file Cube can't compile or run is never committed. Cube reads a join's SQL only when a query crosses the join, so a model whose join names a member that is gone still compiles: that case is Dipper's to refuse. Dipper keeps no list of the keys a cube may hold and doesn't parse a member's SQL, so a Cube feature Dipper has never heard of works when Cube runs it.
  - **Dipper refuses four things,** when the draft is saved, previewed, and published alike.
    1. The published file changed after the draft started. The draft is discarded and made again.
    2. A member, or the cube, would disappear while an app, a hub, a skill, a setting, an app's draft, a routine, or a person's Home names it, or while the SQL of a member or a join left in the model does. A member a cube takes from the cube it `extends` counts as its own, and a metric replaced by a dimension or a segment of the same name counts as gone. The refusal names each use, and names `model.rename` for a rename. The cube keeps its name: `model.rename` renames it and `cube.remove` removes it.
    3. A view made in Dipper would break in a way it isn't broken now, such as a join it crosses that is no longer many-to-one. The refusal names the view, which is changed first.
    4. A cube in the file holds a [pre-aggregation](#changing-the-model). The refusal says to build a summary table in dbt instead.
  - **Dipper warns, and the person decides.** The preview and the question before publish say in plain words, for every cube the draft changes or adds in the file, when it changes who can see something (the access policy, the cube's `public` flag, a member's `public` flag, a member a query may newly name or no longer name, a new member that says it is public, or a removed member that said so) or what the cube reads (its SQL, table, `extends`, data source, key, or joins); when it changes anything outside the drafted cube in its file; when it leaves a cube without the date its metrics are counted by, whether the dimension goes, stops being a time, or is no longer named; when it gives a metric a title another listed metric has, where a metric with no title goes by its name, and a view's metric counts with the title Cube gives it in the model as drafted; and when a member it adds or changes reads a personal column without the `pii` flag, or one nobody has [reviewed](#column-facts), which names `cube.review`; and when it takes a recorded personal mark off. A developer can make each of these changes in the client repo, so Dipper says what it sees and doesn't block.
  - **Not checked.** Whether a column another cube hides becomes visible here, and whether a group sees more or less than before. Dipper reads the words of a member's SQL only for the personal-data warning, which catches a mistake and is no promise about SQL it can't read. For a member that would disappear it reads each member's own SQL and filters and each join's SQL, and no SQL written deeper in a member, such as a `case` label's.
  - **A rename isn't guessed.** A member under a new name shows as one removed and one added, which works while nothing of Dipper's uses the old name.
  - **The preview** says what the draft changes, by member: added, removed, retitled, changed, and moved within its list, and which of the cube's own keys change. A change to another cube of the file names that cube, and a cube added or removed is said as one change. A member that is both retitled and changed is named under each. It lists what uses anything the draft changes and keeps, and every warning. It gives the file as it is and as publishing would write it, and an AI model reads a long file as its changed lines alone.
    - **Numbers, before and after.** Each metric the draft changes, adds, or removes, over the last 30 completed days and the last 12 completed months, or over all time for a cube with no date. A segment is shown by one metric over the rows it keeps. A metric or segment the draft reaches another way is shown too: through what the cube reads, the date its metrics are counted by, or a member its own SQL names, in any cube. Each side uses its own date. If only one side has a date, compare both over all time so they cover the same period.
    - **Only what the person can query.** Cube runs both sides with the person's own groups. An added metric has no number from before, and a removed one none after. Neither is shown as zero, nor is one Cube can't run.
    - **Whatever has no numbers says why:** a dimension, a new title, a join or key, which moves only a question that crosses a join, who sees the cube, a view in the file, a cube that `extends` a changed one, a metric the person can't query, and one Cube can't run, with Cube's own words.
    - **Large cubes.** A preview asks for at most 12 groups of up to 12 metrics each, the draft's own changes first, and names what it leaves out. If Cube rejects a group, Dipper can retry up to 12 metrics individually across the preview, only on the side that failed. It doesn't retry a timeout or a connection failure this way.
    - **Not built:** numbers for members reached through SQL written deeper in a member, such as a `case` label's, and the warnings of `dipper validate`.
  - **Publish** asks every time, once for the whole draft, in Dipper's own words from the preview, and must name the draft version the person saw. Cube runs the file again first. It commits as the person. A routine's standing permission never covers it.
  - **What keeps its own command.** `cube.draft` adds a new cube on its marts, in a new file. `cube.change` changes a cube's date, sources, lookups, mart, table, and key in one step, and writes that SQL from marts the dbt project describes and the calendar join from the date. A join is added after a preview that counts rows. An admin who isn't a developer changes which groups see a cube with `cube.access.draft`. A view, removing a cube, and a rename of something in use keep theirs too. `metric.draft`, `segment.draft`, and `dimension.draft` stay until a cube's draft shows a metric's numbers and writes a date's time zone.
- **Written by hand or made in Dipper,** the same rules hold. The text a draft doesn't replace stays as it was, comments and layout included. A model written in JavaScript or with Jinja is edited in the client repo, which Dipper has no command for yet.
- **The same checks for a hand edit** aren't built: `dipper validate` will run these checks on the client repo where it can. It has no file from before, so it will report what is broken now, where publish refuses what the draft would break.
- **Something in use can change.** Metrics get fixed and redefined, so a change to one that apps or routines use is allowed, once the preview and the question before publish have named everything that uses it ([#442](https://github.com/ask-dipper/dipper/issues/442)).
- **Something in use can't be removed.** A remove is refused while anything of Dipper's uses the cube or the member, and names what does, so the person changes those first.
- **A rename** changes the name everywhere the client repo uses it, in the same commit, and in drafts, routines, and people's Home. A cube's name can change this way too.
- **Who sees it** can be widened or narrowed, for a cube or one member. Where Dipper writes the policy, for a new cube, metric, segment, or dimension, a column another cube hides stays hidden here until that cube's policy changes too. A draft of a cube's file doesn't check that, as above.
- **Personal data.** A `pii` flag can be added and removed. Removing one shows a customer detail to people without the `pii` scope, so the preview and the question before publish say so by name.
- **Joins** follow the checks in [Joining cubes](#joining-cubes).
- **Views** follow [Managing Cube views](#managing-cube-views).
- **Pre-aggregations** are refused, in a draft and by `dipper validate`. The stack runs no Cube Store, so every query one covers would fail. With Cube Store, one can also serve totals that are too low while it builds, and numbers from before the last load. A slow question gets a summary table in dbt, with a cube of its own.
- **SQL of a cube's own, for lookups only.** Dipper writes a cube's SQL for its [lookups](#lookups), from marts the dbt project describes. Any other SQL of a cube's own, and `extends`, stay in the client repo.

## Managing Cube views

A Cube view gives people one place to query selected fields from one or more fact cubes and the dimensions they join. It doesn't change how the source metrics are calculated or hide the source cubes. For example, `sales_analysis` can expose `sales.net_revenue`, the category from `sales.products`, and the supplier region from `sales.products.suppliers`.

- **One fact cube.** A developer picks an existing cube as the root, measures from that cube, and dimensions from the root or from cubes it reaches. Each hop follows an existing many-to-one or one-to-one join in its declared direction. Single-column and composite joins can both be used. The developer names the path and each field; a view never includes new source fields automatically. Each view field has a unique name in queries and can have a different name from its source.
- **One audience.** The developer names at least one group, and every named group sees the same fields. A group must already be able to query every field on its source cube. Cube views don't inherit source member restrictions, so Dipper writes the view's own access policy. Dipper refuses hidden fields and paths with policies it can't evaluate. A personal-data field can be included: Dipper writes `meta: { pii: true }` on it in the view, so it is masked there as on its source cube, and validation refuses a managed view that drops the flag. Preview names the audience, and publish checks in Cube that the view works for allowed groups and is unavailable to excluded groups.
- **Draft, preview, publish, and remove.** Developers and the support account manage these views from chat and the CLI, not the analyst profile of external MCP. A new or changed view uses `cube.view.draft`, then `draft.preview` and `draft.publish` with the kind `cube.view`, following the shared, versioned flow under [Changing the model](#changing-the-model). Preview shows the fields, paths, audience, and what uses the view. It runs the draft in Cube but returns no data values. Publish saves a native Cube view in `model/views/` and commits as the person. Chat asks before publishing or removing it. A published view is available in discovery and can be queried directly or used in an app. Its freshness follows the current source cubes along its paths, rather than a copy of their freshness settings.
- **Existing uses stay intact.** Dipper refuses to remove a view or a field while something still uses it and names those uses. A source rename can update the view's reference in the same commit while keeping the view field's public name. Dipper refuses other source changes that would break a published path or expose a field to a group that no longer has access to it, naming the affected views. This includes changes that mark an included field as personal data, until the view flags it too. `dipper validate` checks for the same problems after direct client-repo edits and must run before those edits are deployed.
- **Written by hand.** A view a person wrote in a YAML file, which may select fields in ways `cube.view.draft` doesn't write, such as a wildcard, a prefix, or a folder, is changed as text, as a cube's file is under [Changing the model](#changing-the-model). `cube.view.get` returns the view's file and says whether Dipper made the view. `cube.view.edit` takes exact replacements of that text and saves one shared, versioned draft of the file, previewed and published with the kind `cube.view.edit`. Its preview shows the file as it is and as publishing would write it, and no data. It also changes a view made in Dipper, which keeps its rules while it carries Dipper's mark.
  - **Cube says what the view holds.** Dipper doesn't read a hand-written view's selection. Each time the draft is saved, previewed, or published, Cube compiles the model with the draft, and Dipper asks it which fields each group sees of every view in the file, now and as drafted. A draft Cube can't compile isn't saved.
  - **Dipper refuses** a draft of a file that changed since the draft started, a field that would disappear, or become a measure where it was a dimension, while something of Dipper's names it, a view made in Dipper that would break its rules, and a change to a cube of the same file, which `cube.edit` makes.
  - **Dipper warns, and the person decides.** The draft says which fields each view gains and loses, which of the view's own keys change, each view added or removed, what uses a changed view, and which groups would see more or less of it. A view doesn't take its source cubes' restrictions, so the warning says to check that each group may see a gained field on its source cube and that a personal-data field keeps its flag. Dipper doesn't check either for a hand-written view.
  - **Preview and publish** have Cube run every field of each view the draft adds or changes: each measure alone, and each dimension and segment with the view's first measure, so the join that reaches it is crossed. Publish asks every time, since it can change who sees a field, and commits as the person. A routine's standing permission never covers it.
  - **Remove.** `cube.view.remove` removes a hand-written view that has its file to itself, by the same checks. A view that shares its file is taken out with `cube.view.edit`.
  - **Not built.** A new view Dipper's draft format can't describe, written from nothing, and a view written in JavaScript or in a file with Jinja.
- **Limits.** No view calculations outside multi-fact views, and no Data page editor.
- **Acme verification.** Publish and use a view with a two-hop path that includes a composite join. Check that its totals match the source cube, unmatched fact rows still count under an empty dimension, and excluded groups cannot discover or query the view. Check that a later source restriction or removal of a used join is refused.

### Multi-fact views

Use `multi_fact` in `cube.view.draft` to combine two or more facts. Put them first in `paths`, two unless `facts` says how many, then list their shared dimension cubes by name. Acme checks the native view through `query.run` on the pinned Cube version.

- **Fact cubes and explicit shared dimensions.** A developer selects existing measures from each fact and fields from dimension cubes that every fact joins directly, many-to-one or one-to-one. Dipper neither creates those dimensions nor adds the joins, with one exception: the [calendar cube](#the-calendar-cube), which every cube with a date joins, is the shared dimension of facts counted by day. Cube aggregates each fact at the query's level of detail before combining the results. A group that appears in only one fact still shows up. A query using both facts groups and filters by shared dimensions. A condition on just one fact belongs in that fact's measure.
- **Measures across the facts.** The developer can add measures calculated from the facts' selected measures, each named in braces by its name in the view, such as `1.0 * COALESCE({orders_count}, 0) / NULLIF({visits_count}, 0)` for a rate, `{revenue} / NULLIF({spend}, 0)` for a return on spend, or `{gross} - {refunds}`. Each has a name, a description, and a format: a number, currency, or a percent. The SQL holds only those measures, numbers, arithmetic, and plain functions such as `COALESCE`, `NULLIF`, `ROUND`, and `CASE`: no column, string, or subquery. Dipper writes a native `multi_stage` measure. It calculates from the totals for each result, not an average over smaller groups. The component measures keep the values Cube returns. For example, orders divided by visits in the same day and channel is not an attribution of individual orders to visits.
- **The same lifecycle and audience.** Use the existing chat and CLI view commands. Preview names the facts, their shared dimensions, each calculated measure's SQL, and the audience, without returning values. Every named group must be able to query every selected source field. Preview and publish check the audience and run the draft in Cube, including a grouped query that uses every fact. Apps and discovery use the published fields as usual. Freshness follows all of the view's current source cubes.
- **Protect every side.** A source edit that removes a required join, removes a selected field, or makes a selected field unavailable to the view's audience is refused and names the view. Source renames preserve public field names. Validation applies the same rules after client-repo edits. Existing single-fact views keep their draft format and behavior.
- **Scope.** No columns in a calculated measure, automatic dimension creation, or Data page editor. The first release covers grouped queries and totals, not ungrouped rows across facts.

## Metrics page

A reference page, opened from the avatar menu, that lists every metric a person's groups can query. It reads the same definitions as the hover cards and shows no live values, so it loads without running queries.

- With no search and no area chosen, the list is grouped by area, the cube a metric belongs to, in the model's order.
- Each metric shows its icon, title, description, aliases, whether higher or lower is better, its targets, the apps that use it, "From," its area, and "Split by," the dimensions its cube offers, such as channel, product, month, and customer type.
- **Unlisted metrics.** Metrics with `meta.unlisted: true` are hidden by default. When any exist, a "Show unlisted" toggle in the toolbar reveals them with an "Unlisted" tag; opening a direct link to an unlisted metric also shows it. A copy also shows "Copy of," the metric it holds and that metric's area.
- **Edit wording.** A developer or the support account gets an "Edit wording" button on a metric, which opens its title, description, aliases, icon, and whether it is unlisted to change. This works for every metric, written by hand or made in Dipper. Saving runs `metric.set_wording`, which rewrites only those parts of the metric in its cube file and commits as the person, like any publish. Nothing about the calculation changes, so Cube isn't asked to run the metric first. A new title changes only the name people see: the metric's name in queries stays, so apps, alerts, and skills that use it keep working. Another metric's title is refused, unless the title stays as it was. A title or an alias that another metric also goes by is a warning. The icon is picked from the icons apps use, and one that isn't changed stays as the file has it. A metric whose file Dipper can't edit safely, or one a cube inherits from another, is refused and edited in the client repo. Not from the agent or external MCP.
- **Drafts.** A developer also sees each metric's draft here, in its cube's group, and opens it to its preview, which runs in Cube. It is the one place the page runs a query ([interface](interface.md#drafts-in-the-app)).
- A "Not tracked yet" section lists terms.
