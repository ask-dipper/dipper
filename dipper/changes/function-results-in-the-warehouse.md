- Developers can save a function's result as a table in the warehouse with `function.write`, such as a
  churn score for each customer, and a routine can keep it current. Upgrade step: needs Dipper
  Connectors 12.1.0. Make one folder both can read, and set `DIPPER_FUNCTION_RESULTS_DIR` in the
  client's `.env` and `FUNCTION_RESULTS_HOST_DIR` in `connectors.env` to it, as in
  [the setup guide](../docs/new-client.md). Without it, `function.write` isn't offered.
