- On the Data health page, developers see the tables dbt checks left in the warehouse: each check's state, when
  it ended, how long its tables stay and how much they take. `dbt.check.list` lists the same in chat and
  the CLI, and `dbt.check.refresh` looks again without deleting anything. Upgrade step: upgrade Dipper
  Connectors to the release whose `dbt_check_sweep` reports sizes.
