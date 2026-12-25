// Acme with no dbt project: every main cube workflow either works or is refused with an error that
// names a Dipper command (concept/metrics.md#column-facts), never a file to edit.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { commands, runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, BIG, reviewed } from "../test/metric-repo.ts";
import { readModel } from "../model/model.ts";
import { commitAll, copyOfRepo, fixtureRepo } from "../test/client-repo.ts";

const fake = fakeCube();
const NAMES = commands.map(({ name }) => name);

async function acmeWithoutDbt(): Promise<string> {
  const repoDir = await fixtureRepo();
  await rm(join(repoDir, "transform"), { recursive: true });
  await git(repoDir, ["init", "--quiet"]);
  await git(repoDir, ["config", "--local", "maintenance.auto", "false"]);
  await commitAll(repoDir, "Start");
  return repoDir;
}

/** The members a query names, by kind, whatever it asks for. */
function named(query: unknown, key: string): string[] {
  const value: unknown =
    typeof query === "object" && query !== null
      ? Object.entries(query).find(([k]) => k === key)?.[1]
      : [];
  return Array.isArray(value) ? value.map(String) : [];
}

/** Cube, answering any query with one row where every count is one. */
function answer(query: unknown): Record<string, unknown> {
  const measures = named(query, "measures");
  const dimensions = named(query, "dimensions");
  const typed = (names: string[], type: string) =>
    Object.fromEntries(names.map((name) => [name, { type, title: name }]));
  return {
    annotation: {
      measures: typed(measures, "number"),
      dimensions: typed(dimensions, "string"),
      timeDimensions: {},
    },
    data: [
      Object.fromEntries([
        ...measures.map((name) => [name, 1]),
        ...dimensions.map((name) => [name, "a"]),
      ]),
    ],
  };
}

let who: Context;

beforeEach(async () => {
  const repoDir = await copyOfRepo("acme-without-dbt", acmeWithoutDbt);
  who = authorIn(fake, "omar@acme.com", repoDir);
  const model = await readModel(repoDir);
  const listed = model.flatMap(({ cube }) => [
    ...["rows", "keys", "filled_0", "values_0"].map((name) => `${cube.name}.dipper_${name}`),
    ...(cube.measures ?? []).map(({ name }) => `${cube.name}.${name}`),
  ]);
  const fields = model.flatMap(({ cube }) =>
    (cube.dimensions ?? []).map(({ name }) => `${cube.name}.${name}`),
  );
  const members = [
    ...listed.map((name) => ({ name, kind: "measure" as const })),
    ...[...fields, "orders.metro_match"].map((name) => ({ name, kind: "dimension" as const })),
  ];
  fake.members.set("everyone", members);
  fake.draftMembers.set("everyone", members);
  fake.replies.push(...Array.from({ length: 40 }, () => answer));
});

const METRIC = { ...BIG, filter: "{CUBE}.net_revenue_amount > 200" };
const ONE_TO_ONE = {
  cube: "orders",
  to: "customers",
  column: "note",
  to_column: "customer_id",
  relationship: "one_to_one",
};
const METRO = {
  cube: "orders",
  to: "geo",
  us_location: { zip: "ship_zip", city: "ship_city", state: "ship_state", country: "ship_country" },
};

/** Each workflow, with what it says on columns nobody has reviewed. */
const WORKFLOWS: [string, Record<string, unknown>][] = [
  ["cube.list", {}],
  ["cube.get", { name: "orders" }],
  ["mart.list", {}],
  ["workspace.validate", {}],
  ["cube.review", { cube: "orders", columns: [{ name: "ship_zip", pii: true }] }],
  ["metric.draft", METRIC],
  [
    "segment.draft",
    {
      cube: "orders",
      title: "Big",
      description: "Big orders.",
      sql: "{CUBE}.net_revenue_amount > 200",
    },
  ],
  ["dimension.draft", { cube: "orders", title: "Note", type: "string", column: "note" }],
  ["cube.change", { cube: "orders", title: "All orders" }],
  ["cube.change", { cube: "orders", date: "ordered_at" }],
  ["cube.change", { cube: "orders", primary_key: "note" }],
  ["cube.change", { cube: "orders", mart: "fct_orders" }],
  [
    "cube.change",
    {
      cube: "orders",
      lookups: [{ mart: "dim_products", on: [{ column: "note", to_column: "sku" }] }],
    },
  ],
  ["cube.access.draft", { cube: "orders", groups: ["finance"] }],
  ["cube.join.preview", ONE_TO_ONE],
  ["cube.join.add", ONE_TO_ONE],
  [
    "cube.join.preview",
    { cube: "orders", to: "geo", column: "ship_cbsa", to_column: "metro_code" },
  ],
  ["cube.join.preview", METRO],
  ["cube.join.preview", { cube: "orders", to: "geo" }],
  ["cube.join.add", METRO],
  [
    "cube.draft",
    {
      mart: "fct_orders",
      title: "More orders",
      description: "One row per order.",
      dimensions: [],
      metrics: [],
      groups: ["everyone"],
    },
  ],
];

describe("Acme with no dbt project", () => {
  for (const [name, input] of WORKFLOWS) {
    it(`${name} ${JSON.stringify(input).slice(0, 90)} works or names a command`, async () => {
      const outcome = await runCommand(name, input, who);
      const said = outcome.ok ? undefined : outcome.error.message;
      expect(said === undefined || NAMES.some((each) => said.includes(each)) || said).toBe(true);
    });
  }

  it("goes from unreviewed to a metric and a metro match without a second cube", async () => {
    await reviewed(who.repoDir, "orders", [
      { name: "net_revenue_amount", pii: false },
      { name: "ship_zip", pii: true },
      { name: "ship_city", pii: true },
      { name: "ship_state", pii: false },
      { name: "ship_country", pii: false },
    ]);
    expect(await runCommand("metric.draft", METRIC, who)).toMatchObject({ ok: true });
    const metro = await runCommand("cube.join.preview", METRO, who);
    expect(metro.ok || metro.error.message).toBe(true);
  });
});
