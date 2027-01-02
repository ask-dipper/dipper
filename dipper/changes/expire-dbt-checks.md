- A developer can keep the tables a dbt check built for up to 14 days with `draft.check.keep`. With the
  new `dbt.drop_expired_checks` setting on, Dipper Connectors deletes them a day after the check ends,
  so an open draft no longer holds storage for good. Upgrade step: upgrade Dipper Connectors to the
  release with `dbt_check_sweep`, read its first report in Dagster, then turn the setting on.
