// cube.list, with a fake Cube: the cubes and columns the Data page browses
// (concept/interface.md#data-page).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Value } from "typebox/value";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { findPerson, type Role } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { CubeList } from "../cubes/listed.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const fake = fakeCube();
let access: string;

beforeAll(async () => {
  access = await readAccessFile(repoDir);
});

/**
 * A person in Acme's access.yaml, as a developer unless `role` says: sam is in marketing, and
 * maya, an admin, in finance and pii.
 */
const as = (email: string, role: Role = "developer"): Context => ({
  person: { ...findPerson(access, email), role },
  cube: fake.cube,
  timezone: "America/New_York",
  weekStart: "monday",
  repoDir,
  now: () => new Date("2026-11-18T14:00:00Z"),
  surface: { name: "cli" },
});

beforeEach(() => {
  fake.cubeMeta.clear();
  fake.cubeWording.clear();
  fake.members.set("everyone", [
    {
      name: "orders.count",
      kind: "measure",
      title: "Orders Orders",
      shortTitle: "Orders",
      description: "Orders placed, less those cancelled since.",
      type: "number",
    },
    {
      name: "orders.sales_channel",
      kind: "dimension",
      shortTitle: "Sales channel",
      description: "The channel or app that created the order.",
      type: "string",
    },
    { name: "orders.ordered_at", kind: "dimension", shortTitle: "Order date", type: "time" },
    {
      name: "orders.customer_email",
      kind: "dimension",
      shortTitle: "Customer email",
      type: "string",
      meta: { pii: true },
    },
    { name: "orders.returning", kind: "segment", shortTitle: "Returning customers" },
    { name: "visits.sessions", kind: "measure", shortTitle: "Sessions", type: "number" },
  ]);
  fake.members.set("finance", [
    { name: "orders.cogs", kind: "measure", shortTitle: "Cost of goods sold", type: "number" },
    { name: "orders.supplier", kind: "dimension", shortTitle: "Supplier", type: "string" },
    { name: "margins.margin", kind: "measure", shortTitle: "Margin", type: "number" },
  ]);
  fake.cubeMeta.set("orders", { date: "ordered_at", icon: "shopping-cart" });
  fake.cubeWording.set("orders", { title: "Orders", description: "One row for each order." });
});

async function listed(email: string): Promise<CubeList> {
  const outcome = await runCommand("cube.list", {}, as(email));
  if (!outcome.ok || !Value.Check(CubeList, outcome.result)) {
    throw new Error(`cube.list failed: ${JSON.stringify(outcome)}`);
  }
  return outcome.result;
}

describe("cube.list", () => {
  it("gives each cube its icon, and a box to one that names none", async () => {
    const { cubes } = await listed("sam@acme.com");
    expect(cubes.map(({ name, icon }) => [name, icon])).toEqual([
      ["orders", "shopping-cart"],
      ["visits", "box"],
    ]);
  });

  it("gives a box to a cube whose icon isn't an icon's name", async () => {
    fake.cubeMeta.set("orders", { date: "ordered_at", icon: "Not An Icon" });
    const { cubes } = await listed("sam@acme.com");
    expect(cubes[0]?.icon).toBe("box");
  });

  it("lists each cube the person's groups can query, its dimensions, then its metrics", async () => {
    const { cubes } = await listed("sam@acme.com");
    expect(cubes.map(({ name, title }) => [name, title])).toEqual([
      ["orders", "Orders"],
      ["visits", "visits"],
    ]);
    expect(cubes[0]).toMatchObject({
      description: "One row for each order.",
      date: "orders.ordered_at",
    });
    expect(cubes[0]?.columns).toEqual([
      {
        name: "orders.sales_channel",
        kind: "dimension",
        title: "Sales channel",
        description: "The channel or app that created the order.",
        type: "string",
      },
      { name: "orders.ordered_at", kind: "dimension", title: "Order date", type: "time" },
      {
        name: "orders.count",
        kind: "metric",
        title: "Orders",
        description: "Orders placed, less those cancelled since.",
        type: "number",
        calculation: { aggregation: "count", filters: ["NOT {CUBE}.is_cancelled"] },
      },
    ]);
  });

  it("lists each cube's segments, the filters it saves by name", async () => {
    fake.members.set("finance", [
      ...(fake.members.get("finance") ?? []),
      { name: "orders.wholesale", kind: "segment", shortTitle: "Wholesale" },
    ]);
    const sam = await listed("sam@acme.com");
    expect(sam.cubes.map((cube) => cube.segments)).toEqual([
      [{ name: "orders.returning", title: "Returning customers" }],
      [],
    ]);
    const maya = await listed("maya@acme.com");
    expect(maya.cubes[0]?.segments.map((segment) => segment.name)).toEqual([
      "orders.returning",
      "orders.wholesale",
    ]);
  });

  it("lists the cubes each cube joins, from the model files, but never one for other groups", async () => {
    // Acme's model files: margins joins products, many margins rows to one product.
    fake.members.set("finance", [
      ...(fake.members.get("finance") ?? []),
      { name: "products.title", kind: "dimension", shortTitle: "Product", type: "string" },
    ]);
    const maya = await listed("maya@acme.com");
    const joins = new Map(maya.cubes.map((cube) => [cube.name, cube.joins]));
    expect(joins.get("margins")).toEqual([{ cube: "products", relationship: "many_to_one" }]);
    expect(joins.get("orders")).toEqual([]);
    const sam = await listed("sam@acme.com");
    expect(sam.cubes.flatMap((cube) => cube.joins)).toEqual([]);
  });

  it("says how each metric is worked out, from the model files", async () => {
    // Acme's orders.yml: count counts the rows that weren't cancelled.
    const { cubes } = await listed("sam@acme.com");
    const count = cubes[0]?.columns.find((column) => column.name === "orders.count");
    expect(count?.calculation).toEqual({
      aggregation: "count",
      filters: ["NOT {CUBE}.is_cancelled"],
    });
    const dimension = cubes[0]?.columns.find((column) => column.kind === "dimension");
    expect(dimension?.calculation).toBeUndefined();
  });

  it("counts the cubes and columns only other groups see, and never names them", async () => {
    const sam = await listed("sam@acme.com");
    expect(sam.restrictedCubes).toBe(1);
    expect(sam.cubes.map((cube) => cube.restrictedColumns)).toEqual([3, 0]);
    expect(JSON.stringify(sam)).not.toMatch(/cogs|supplier|margin|email/i);
  });

  it("counts nothing for someone whose groups see the whole model, without Dipper's own cubes", async () => {
    const maya = await listed("maya@acme.com");
    expect(maya.restrictedCubes).toBe(0);
    expect(maya.cubes.map((cube) => cube.name)).toEqual(["orders", "visits", "margins"]);
    expect(maya.cubes.map((cube) => cube.restrictedColumns)).toEqual([0, 0, 0]);
  });

  it("leaves out a column of personal data for people without the pii scope", async () => {
    const email = (list: CubeList) =>
      list.cubes[0]?.columns.find((column) => column.name === "orders.customer_email");
    expect(email(await listed("sam@acme.com"))).toBeUndefined();
    expect(email(await listed("maya@acme.com"))?.title).toBe("Customer email");
  });

  it("is for developers and admins", async () => {
    const refused = await runCommand("cube.list", {}, as("sam@acme.com", "editor"));
    expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
    // Maya is an admin, whatever her role.
    expect(await runCommand("cube.list", {}, as("maya@acme.com", "viewer"))).toMatchObject({
      ok: true,
    });
    expect(await runCommand("cube.list", {}, as("maya@acme.com", "developer"))).toMatchObject({
      ok: true,
    });
  });

  it("leaves out the date of a cube whose date the groups can't see", async () => {
    fake.cubeMeta.set("visits", { date: "visited_at" });
    const { cubes } = await listed("sam@acme.com");
    expect(cubes[1]?.date).toBeUndefined();
  });
});

describe("cube.list with multi-fact views", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  async function multiFactRepo(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "dipper-cube-list-view-"));
    tempDirs.push(dir);
    await mkdir(join(dir, "model/cubes"), { recursive: true });
    await mkdir(join(dir, "model/views"), { recursive: true });
    await writeFile(join(dir, "access.yaml"), access);
    await writeFile(
      join(dir, "model/cubes/calendar.yml"),
      "cubes:\n  - name: calendar\n    dimensions:\n      - { name: day, type: time }\n",
    );
    await writeFile(
      join(dir, "model/cubes/sales.yml"),
      "cubes:\n  - name: sales\n    joins: [{ name: calendar, relationship: many_to_one }]\n    measures: [{ name: net_revenue, type: sum }]\n",
    );
    await writeFile(
      join(dir, "model/cubes/paid_ads.yml"),
      "cubes:\n  - name: paid_ads\n    joins: [{ name: calendar, relationship: many_to_one }]\n    measures: [{ name: spend, type: sum }]\n    dimensions:\n      - { name: platform, type: string }\n      - { name: report_date, type: time }\n",
    );
    await writeFile(
      join(dir, "model/views/scorecard.yml"),
      `views:
  - name: scorecard
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes: [{ name: spend, alias: total_ad_spend }, platform, report_date]
      - join_path: calendar
        includes: [day]
    measures:
      - name: mer
        type: number
        multi_stage: true
        sql: "{CUBE.net_revenue} / NULLIF({CUBE.total_ad_spend}, 0)"
`,
    );
    return dir;
  }

  it("annotates one-fact dimensions with visible compatible metrics and suppresses one-fact view dates", async () => {
    const dir = await multiFactRepo();
    fake.members.set("everyone", [
      { name: "scorecard.net_revenue", kind: "measure", shortTitle: "Net revenue" },
      { name: "scorecard.mer", kind: "measure", shortTitle: "MER" },
      { name: "scorecard.platform", kind: "dimension", shortTitle: "Platform", type: "string" },
      { name: "scorecard.report_date", kind: "dimension", shortTitle: "Report date", type: "time" },
      { name: "scorecard.day", kind: "dimension", shortTitle: "Date", type: "time" },
    ]);
    fake.members.set("finance", [
      { name: "scorecard.total_ad_spend", kind: "measure", shortTitle: "Ad spend" },
    ]);
    fake.cubeMeta.set("scorecard", { date: "report_date" });

    const mayaOutcome = await runCommand("cube.list", {}, { ...as("maya@acme.com"), repoDir: dir });
    if (!mayaOutcome.ok) {
      throw new Error(mayaOutcome.error.message);
    }
    const mayaScorecard = Value.Parse(CubeList, mayaOutcome.result).cubes.find(
      (cube) => cube.name === "scorecard",
    );
    expect(mayaScorecard?.date).toBeUndefined();
    expect(
      mayaScorecard?.columns.find((col) => col.name === "scorecard.platform")?.splitsOnly,
    ).toEqual(["scorecard.total_ad_spend"]);
    expect(
      mayaScorecard?.columns.find((col) => col.name === "scorecard.day")?.splitsOnly,
    ).toBeUndefined();

    // Sam does not see scorecard.total_ad_spend, so splitsOnly never leaks it.
    const samOutcome = await runCommand("cube.list", {}, { ...as("sam@acme.com"), repoDir: dir });
    if (!samOutcome.ok) {
      throw new Error(samOutcome.error.message);
    }
    const samScorecard = Value.Parse(CubeList, samOutcome.result).cubes.find(
      (cube) => cube.name === "scorecard",
    );
    expect(
      samScorecard?.columns.find((col) => col.name === "scorecard.platform")?.splitsOnly,
    ).toEqual([]);
  });
});
