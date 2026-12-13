# Plugins

A plugin is a [built-in skill](skills.md#built-in-skills) folder that holds instructions for Dipper to set one named thing up for a brand: a data source, a subject's models and cubes, or a skill. A developer runs it, and the agent follows the instructions through the same commands as any other work.

A plugin is a skill folder and nothing else. It has no manifest, no install record, and no registry of its own, and no code treats it as its own kind. What makes a built-in skill a plugin is what its steps do: they set one thing up, where another skill does a job such as an analysis, or builds whatever the person describes.

People read a plugin as "Instructions for Dipper to set up" and the thing it sets up, such as "Instructions for Dipper to set up Shopify sales". The proposed [Discover](marketplace.md#data-models) page shows what a plugin sets up, such as a data model, not a separate Plugins category.

The one plugin today, `shopify-sales`, sets up a subject's models and cubes. The agent looks at the loaded data, asks where the brand differs, and drafts the standard files. A new client gets tables and metrics its team can trust in one sitting, where building them one model and one cube at a time takes days.

A plugin is named by what it sets up. One that sets up a subject is named by the subject, not by a source: `shopify-sales`, not `configure-shopify`. Some subjects read several sources, such as marketing spend across ad platforms.

## The plugin folder

A plugin lives with the other built-in skills in Dipper's code, so every client has it without copying anything.

```text
skills/built-in/shopify-sales/
  SKILL.md        the method: what to look at, what to ask, what to draft, what to prove
  reference/      only in a plugin that brings standard files
    dbt/          the standard dbt models, what their columns mean, and their checks
    cubes/        the standard cubes, one file each
```

- **`SKILL.md`** is a skill like any other ([the skill file](skills.md#the-skill-file)), written for the agent: which sources to turn on and load, what to look at before asking anything, the questions and the usual answer to each, where brands usually differ and what to do about each, the metrics to prove against the source's own report, and the ones to put on Home.
- **`reference/`** is the one extra folder a built-in skill may hold. A plugin has it only when it brings standard files, such as models and cubes. A client's own skill can't, since a client's models and cubes already live in its repo.
- **The reference files are real files.** Each model and cube works as shipped, with the usual answer to every question, so a plugin is tested like any client's repo. There is no fill-in-the-blank text.
- **A model reads only cleaned tables of the plugin's sources,** and other models of the same plugin. It follows the same rule as a model drafted in Dipper: one plain `select`, with `source()` and `ref()` as its only Jinja ([dbt models](data-stack.md#changing-dbt-models)).
- **Definitions follow the source's own reports,** so a brand's numbers match what its team already sees ([client zero](client-zero.md#starter-kit)).
- **A model declares what Pipelines' checks ask of a client's marts,** so it lands in a Pipelines client with nothing to add: its grain and key, and for every column its type, its meaning, and whether it is personal. A Shopify ID is named `shopify_<thing>_id`, and an amount ends in `_amount` and sits beside its `currency_code`.
- **A plugin names no brand.** Nothing in its files is specific to one client. A test checks that every metric the skill names is one its reference cubes define.

The rest of this page is about a plugin that brings models and cubes.

## Fitted to the client

`skill.reference` gives a plugin's reference files fitted to this client, for people who build. Two things are fitted, and nothing else in a file changes.

- **How a model names a cleaned table.** In the reference it is `source('staging', '<table>')`. A client on Pipelines reaches cleaned tables as models of the toolkit's dbt package, so its copy says `ref('<table>')`. Acme's copy names its own source, `acme_staging`.
- **Where a cube's table is.** In the reference it is `marts.<model>`. The client's copy names its own marts, such as `lake.marts.fct_orders`. Dipper reads where the marts are from the cubes the client has, and the agent asks only where no cube reads a dbt model yet.
- **On Snowflake,** the SHA-256 hash is spelled `sha2`. A plugin's SQL otherwise keeps to what DuckDB and Snowflake both run.

Each file comes with where it lands: models in `transform/models/marts/<plugin>/`, with the plugin's dashes as underscores, and cubes in `model/cubes/`.

## Setting a plugin up

Only developers and the support account run plugins, since they are the people who build ([access](access.md#roles)). The agent shows the steps as a [plan](chat.md#plans) in the chat.

1. **Connect.** The agent turns on the sources the skill names that are missing, with `source.add`, and loads a recent month, enough to ask good questions.
2. **Interview.** The skill's questions, one at a time, in the chat's [question card](chat.md#asking-questions), each with what the agent found in the loaded data: "38 orders are tagged replacement, and all are worth nothing." "Not sure" keeps the usual answer.
3. **Draft.** The agent drafts each reference file as it came from `skill.reference`, with `dbt.draft` and `cube.draft`. An answer other than the usual one is a change to that draft, and the agent says what it changed. Nothing else differs from the reference.
4. **Check.** `draft.check` builds the drafted models with every test in a scratch area, as for any model. Nothing anyone reads changes.
5. **Publish.** Once the check has passed and the person agrees, the agent publishes the models and then the cubes, with the person's yes naming the drafts they saw. The build that makes the tables starts.
6. **Prove.** The agent shows the skill's proof metrics for the last full month beside what the brand sees in the source's own report, and says what explains any difference. A wrong number goes back to the question behind it.
7. **Home.** Once the person says the numbers look right, the skill's Home metrics go on Home with `home.set`.

- **It never takes over an existing file.** Where the client already has a model or cube under a reference file's name, or a file at its path, the agent stops and asks. The draft commands refuse a name already taken, as they do for any new model.
- **Each file lands as its own draft.** If a step fails partway, the agent picks up from the drafts already saved (`draft.list`) and the files already published, rather than starting again.
- **There is no install record.** What the brand has is its files. A plugin counts as set up for a client when its reference models are in the client's dbt project at their paths.

## The client owns its copy

Once published, the files are the client's, in its own repo. The plugin is where they came from, not something the client depends on: if Dipper's plugins went away, the client's models and cubes would keep working.

A brand's own way of counting fits in one of three places. The agent tries them in this order.

1. **An answer** to one of the skill's questions, made as a change to the draft.
2. **Something new on top:** a client-owned file, such as a dbt model that reads the plugin's models, or a metric added to one of its cubes.
3. **An edit to a file that came from the plugin,** with the existing dbt and cube commands.

## Improvements

A plugin improves with Dipper, in two ways.

- **The method.** A better `SKILL.md` reaches every brand the next time a developer runs it, as for any built-in skill.
- **The files.** When the reference files change, a developer asks the agent to bring the brand up to date, and the same skill compares. It gets the reference files fitted to the client with `skill.reference`, reads the client's copies, and shows each difference in plain words. The developer says which to take, and the agent drafts those as ordinary dbt and cube drafts, which are checked and published as any other change. Where a difference is the brand's own choice, such as an answer or an edit, the agent keeps it and says so.

There is no version number and no update command. The comparison is between the files as they are now, so it works the same after any number of changes on either side.

## The plugins

| Plugin | What it sets up | Reads |
| --- | --- | --- |
| `shopify-sales` | Orders, sales with returns and discounts, customers with new and returning, products | Shopify orders, products, and costs |

Planned, in this order, for [Discover](marketplace.md#data-models): web conversion, margins, marketing spend against budget, then retention, returns, email and SMS, inventory, and profit. Budget is built as a target any metric can have, with marketing spend as its first use. A plugin that can sit on several sources, such as marketing spend, keeps its models on one plain shape and adds a small model per source that turns the source into that shape.

## Acme is built from the plugins

Acme's folder holds each plugin's reference files exactly as they are fitted for Acme, so there is one definition of each model and cube, and Acme's tests are the plugins' tests ([client zero](client-zero.md#starter-kit)). A test fails when a file in Acme's folder differs from the reference fitted for Acme. To change one, change the reference file and Acme's together.
