// Tests for the warehouse scope (concept/access.md#warehouse-access): it opens what reads the
// warehouse to someone who isn't a developer, and nothing that builds the data.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import type { Role } from "../access/result.ts";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { skillsFor } from "../skills/repo.ts";
import { commands, runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const APP = "refund-check";
const SQL = 'select status from "lake"."raw"."refunds"';

const fake = salesCube();
let repo: DraftsRepo;
let customState: CustomAppStateStore;
let cubeDrafts: string;

/** Li, an editor, as access.yaml has them or with another role, holding these scopes. */
function li(scopes: readonly string[], role: Role = "editor"): Context {
  const context = repo.as("li@acme.com");
  const person = { ...context.person, role, scopes };
  return { ...context, customState, cubeDrafts, person };
}

/** The next warehouse query's one row, as Cube returns a draft cube's. */
function warehouseReturns(row: object) {
  const [n, json] = ["dipper_warehouse_query.dipper_n", "dipper_warehouse_query.dipper_row"];
  fake.replies.push({
    annotation: {
      measures: {},
      dimensions: { [n]: { type: "number", title: "n" }, [json]: { type: "string", title: "row" } },
      timeDimensions: {},
    },
    data: [{ [n]: 1, [json]: JSON.stringify(row) }],
  });
}

const refused = (pattern: RegExp) => ({
  ok: false,
  error: { code: "forbidden", message: matching(pattern) },
});

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  customState = memoryCustomState();
  cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-warehouse-access-"));
  fake.draftMembers.set("everyone", [
    { name: "dipper_warehouse_query.dipper_n", kind: "dimension", type: "number" },
    { name: "dipper_warehouse_query.dipper_row", kind: "dimension", type: "string" },
  ]);
});

it("opens only commands that read, notebooks, and a metric's draft to an editor who holds it", () => {
  const { person } = li(["warehouse"]);
  const { person: plain } = li(["pii"]);
  const opened = commands.filter((each) => mayRun(person, each) && !mayRun(plain, each));
  expect(opened.map(({ name }) => name).toSorted()).toEqual([
    "analysis.run",
    "cube.list",
    "draft.preview",
    "draft.query",
    "lineage.builds",
    "lineage.get",
    "mart.get",
    "mart.list",
    "mart.rows",
    "mart.sql",
    "metric.draft",
    "metric.restore_version",
    "source.raw.look",
    "source.tables",
    "warehouse.catalog",
    "warehouse.export",
    "warehouse.query",
  ]);
  const writes = opened.filter(({ effects }) => effects !== "read");
  expect(writes.map(({ name }) => name).toSorted()).toEqual([
    "analysis.run",
    "metric.draft",
    "metric.restore_version",
  ]);
});

it("runs a query for whoever holds it, and names it to an editor who doesn't", async () => {
  expect(await runCommand("warehouse.query", { sql: SQL }, li(["pii"]))).toMatchObject(
    refused(/needs the developer role or higher, or the warehouse scope/),
  );
  warehouseReturns({ status: "late" });
  expect(await runCommand("warehouse.query", { sql: SQL }, li(["warehouse"]))).toMatchObject({
    ok: true,
    result: { rows: [{ status: "late" }] },
  });
});

it("lets an editor who holds it make and run a notebook, until it is taken away", async () => {
  const holder = li(["warehouse"]);
  const create = { app: APP, title: "Refund check", analysis: true };
  const dataset = { source: "warehouse", sql: SQL };
  const ops = [{ op: "dataset.add", name: "refunds", dataset }];
  expect(await runCommand("app.create", create, li([]))).toMatchObject(
    refused(/the developer role, or the warehouse scope/),
  );
  expect(await runCommand("app.create", create, holder)).toMatchObject({ ok: true });
  expect(await runCommand("app.edit", { app: APP, ops }, holder)).toMatchObject({ ok: true });
  warehouseReturns({ status: "late" });
  const run = { app: APP, draft: true };
  expect(await runCommand("analysis.run", run, holder)).toMatchObject({
    ok: true,
    result: { ran: ["refunds"] },
  });
  const asked = fake.queries.length;
  for (const [name, input] of [
    ["analysis.run", run],
    ["app.edit", { app: APP, ops }],
    ["app.draft.get", { app: APP }],
    ["dataset.run", { ...run, dataset: "refunds" }],
  ] as const) {
    expect(await runCommand(name, input, li([]))).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  }
  expect(fake.queries).toHaveLength(asked);
});

it("lets a viewer who holds it query, and still not make a notebook", async () => {
  const viewer = li(["warehouse"], "viewer");
  warehouseReturns({ status: "late" });
  expect(await runCommand("warehouse.query", { sql: SQL }, viewer)).toMatchObject({ ok: true });
  expect(await runCommand("analysis.run", { app: APP, draft: true }, viewer)).toMatchObject(
    refused(/needs the editor role/),
  );
});

it("gives an editor who holds it the skill for notebooks, and none that builds the data", async () => {
  const names = async (scopes: string[]) => (await skillsFor(li(scopes))).map(({ name }) => name);
  const [plain, holder] = [await names([]), await names(["warehouse"])];
  expect(holder.filter((name) => !plain.includes(name))).toEqual(["build-a-notebook"]);
});
