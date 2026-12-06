// freshness.list: how far each source's data is known to be complete, which is what sets a
// result's asOf (concept/data-stack.md#freshness). The Data health page lists it.
import { NOTHING } from "../strict.ts";
import { defineCommand } from "../command.ts";
import { freshnessOf } from "../query/coverage.ts";
import { Freshness } from "../sources/freshness.ts";

export const freshnessList = defineCommand({
  name: "freshness.list",
  description:
    "Lists each source the person's cubes read, with the time up to which its data is known to be complete and the cubes that read it. A result's asOf is the oldest of these among the sources it reads. When the Cube model provides no coverage, no source has a time, and Dipper shows no freshness.",
  input: NOTHING,
  output: Freshness,
  effects: "read",
  role: "viewer",
  run: async (_input, context) => ({ result: { sources: await freshnessOf(context) } }),
});
