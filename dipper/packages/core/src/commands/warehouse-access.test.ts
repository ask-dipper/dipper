// Tests for the warehouse scope (concept/access.md#warehouse-access): it opens what reads the
// warehouse to someone who isn't a developer, and nothing that builds the data.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import type { Role } from "../access/result.ts";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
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

it("lets a viewer who holds it query, and still not make a notebook", async () => {
  const viewer = li(["warehouse"], "viewer");
  warehouseReturns({ status: "late" });
  expect(await runCommand("warehouse.query", { sql: SQL }, viewer)).toMatchObject({ ok: true });
  expect(await runCommand("analysis.run", { app: APP, draft: true }, viewer)).toMatchObject(
    refused(/needs the editor role/),
  );
});
