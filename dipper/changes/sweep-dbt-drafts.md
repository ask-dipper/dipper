- Dipper now refuses a drafted dbt model or macro that hides a second SQL statement behind quotes,
  comments, a dbt block or a macro, such as `select '--' as a; drop table x`. Upgrade step: none.
- `dbt.remove` and `dbt.cleanup` now see a model that reads another only through a comment dbt
  follows, such as `-- depends_on: {{ ref('fct_orders') }}`, so neither deletes a table it needs.
  Upgrade step: none.
- Drafting a new dbt model no longer replaces a YAML file that already has the model's name. Its
  entry is added to that file. Upgrade step: none.
- A YAML file of seeds or snapshots that can't be read is named when you draft any dbt model, instead
  of Dipper reporting a fault of its own. Upgrade step: none.
- `dbt.cleanup` leaves a removed model's name alone once a seed or a snapshot has it, and
  `dbt.cleanup.list` no longer lists it. Upgrade step: none.
- A group of dbt drafts can hold a model that reads the one it is grouped under. It was refused as
  two models that read each other. Upgrade step: none.
- `schedule.status` no longer says the retention pass deletes a custom app's leftover draft records,
  and says it deletes functions' runs after 7 days. Upgrade step: none.
