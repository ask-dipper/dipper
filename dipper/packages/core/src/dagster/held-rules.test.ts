// Which refresh rules the running stack says it holds: none, some, or nothing said at all.
import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import type { Ask } from "./ask.ts";
import { heldRules } from "./held-rules.ts";

const answering =
  (repositoriesOrError: unknown): Ask =>
  async (_question, shape) =>
    Promise.resolve(Value.Parse(shape, { repositoriesOrError }));

const jobs = (...pipelines: unknown[]) => ({
  __typename: "RepositoryConnection",
  nodes: [{ pipelines: [] }, { pipelines }],
});
const build = (...metadataEntries: unknown[]) => ({ name: "dbt_build", metadataEntries });
const held = (rules: unknown) => ({ label: "model_refresh", jsonString: JSON.stringify(rules) });

describe("heldRules", () => {
  it("reads them from dbt_build, wherever Dagster lists it", async () => {
    const rules = { fct_orders: { at: "06:00" } };
    const other = { name: "orders_load", metadataEntries: [held({ fct_other: {} })] };
    expect(await heldRules(answering(jobs(other, build(held(rules)))), undefined)).toEqual(rules);
    expect(await heldRules(answering(jobs(build(held({})))), undefined)).toEqual({});
  });

  it.each([
    ["dbt_build says nothing of rules", jobs(build())],
    ["there is no dbt_build", jobs()],
    ["what it says isn't a list of rules", jobs(build(held("none")))],
  ])("is undefined when %s", async (_when, answer) => {
    expect(await heldRules(answering(answer), undefined)).toBeUndefined();
  });

  it("fails when Dagster can't list its jobs", async () => {
    const said = await heldRules(answering({ __typename: "PythonError" }), undefined).catch(String);
    expect(said).toContain("PythonError");
  });
});
