// The words plainer levels leave out, each with the first level that uses it and what to say before
// then. `wordingProblems` finds them in a text, matching whole words, so a plural is its own entry.

export const JARGON = {
  "ad-hoc": { from: "data", instead: "one-off" },
  dataset: { from: "data", instead: "data" },
  datasets: { from: "data", instead: "data" },
  schema: { from: "data", instead: "layout" },
  SQL: { from: "data", instead: "calculation" },
  Dagster: { from: "technical", instead: "the scheduler" },
  dbt: { from: "technical", instead: "data tables" },
  iframe: { from: "technical", instead: "sealed-off space" },
  mart: { from: "technical", instead: "table" },
  Python: { from: "technical", instead: "custom calculation" },
  runtime: { from: "technical", instead: "app system" },
  sandbox: { from: "technical", instead: "sealed-off space" },
  scope: { from: "technical", instead: "access" },
  scopes: { from: "technical", instead: "access" },
  YAML: { from: "technical", instead: "settings file" },
} as const;
