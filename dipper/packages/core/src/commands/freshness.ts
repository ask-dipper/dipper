// Source cutoffs are not proof of a report's publication (concept/data-stack.md#freshness).
import { NOTHING } from "../strict.ts";
import { defineCommand } from "../command.ts";
import { freshnessOf } from "../query/coverage.ts";
import { Freshness } from "../sources/freshness.ts";

export const freshnessList = defineCommand({
  name: "freshness.list",
  description:
    "Lists each source the person's cubes read, with the time up to which its data is known to be complete and the cubes that read it. A report can be older: use the result's own asOf. When the Cube model provides no coverage, no source has a time, and Dipper shows no freshness.",
  input: NOTHING,
  output: Freshness,
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async (_input, context) => ({ result: { sources: await freshnessOf(context) } }),
});
