- Breaking: `pnpm client:new` no longer takes `--warehouse`, since every workspace is on Snowflake, and
  Dipper refuses to start when `CUBEJS_DB_TYPE` names a warehouse other than Snowflake. Upgrade step:
  leave the option out of any script that runs `pnpm client:new`.
