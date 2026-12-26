- Dipper's Cube and Postgres are checked every 30 seconds once they run, not every 2. On a machine
  with several stacks the old checks used over a core. `pnpm stack` now needs Docker Engine 25 or
  newer, as Dipper Connectors already does. Upgrade step: none.
